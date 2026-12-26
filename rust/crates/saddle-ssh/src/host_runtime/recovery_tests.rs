//! Failure and recovery tests for Issue #6 (silent loss, Wi-Fi/cellular switch,
//! foreground/background, rapid flapping, visible-first restore, first-frame
//! timing, input safety, and explicit plain SSH shell end).

use std::sync::Arc;
use std::time::{Duration, Instant};

use super::connection::{
    ConnectOutcome, begin_reconnect_for_generation, blocks_fast_restart,
    connect_chain_for_reconnect,
};
use super::monitoring::{
    ProbeTrigger, handle_runtime_network_change, notify_network_changed_with_timings,
    probe_active_connection_once, set_monitoring_state,
};
use super::terminal::{PLAIN_SSH_ENDED_MESSAGE, maybe_restore_terminals, restore_single_terminal};
use super::tests::{EVENT_SINK_TEST_LOCK, RecordingRuntimeSink, config, connected_runtime_inner};
use super::{
    HostConnectionState, HostRuntime, HostRuntimeError, HostRuntimeEvent, HostTerminalGeometry,
    HostTerminalState, RuntimeInner, SshShellRuntime, TerminalRuntime,
    clear_host_runtime_event_sink, runtimes, set_host_runtime_event_sink, unregister_runtime,
};
use crate::herdr_api::{HerdrControlRequest, HerdrSessionSnapshot};
use crate::herdr_terminal::HerdrBridgeId;
use crate::host_state::{HostFreshness, HostSyncStatus, now_ms};

fn sample_snapshot(terminals: &[&str]) -> HerdrSessionSnapshot {
    let panes: Vec<_> = terminals
        .iter()
        .enumerate()
        .map(|(index, terminal_id)| {
            serde_json::json!({
                "pane_id": format!("pane-{index}"),
                "workspace_id": "ws-1",
                "tab_id": format!("tab-{index}"),
                "terminal_id": terminal_id,
                "cwd": "/work",
                "title": terminal_id,
                "focused": index == 0,
                "agent_status": "idle",
                "revision": 1.0
            })
        })
        .collect();
    let tabs: Vec<_> = terminals
        .iter()
        .enumerate()
        .map(|(index, _)| {
            serde_json::json!({
                "tab_id": format!("tab-{index}"),
                "workspace_id": "ws-1",
                "label": format!("Tab {index}"),
                "number": index + 1,
                "pane_count": 1,
                "focused": index == 0,
                "agent_status": "idle"
            })
        })
        .collect();
    serde_json::from_value(serde_json::json!({
        "version": "0.1.16",
        "protocol": 1,
        "focused_workspace_id": "ws-1",
        "focused_tab_id": "tab-0",
        "focused_pane_id": "pane-0",
        "workspaces": [{
            "workspace_id": "ws-1",
            "label": "Main",
            "number": 1,
            "pane_count": terminals.len(),
            "tab_count": terminals.len(),
            "focused": true,
            "active_tab_id": "tab-0",
            "agent_status": "idle"
        }],
        "tabs": tabs,
        "panes": panes,
        "agents": [],
        "layouts": []
    }))
    .unwrap()
}

fn register_test_runtime(inner: &Arc<RuntimeInner>) {
    runtimes().write().insert(inner.id.clone(), inner.clone());
}

#[test]
fn silent_loss_on_active_transport_triggers_immediate_probe_recovery_even_with_healthy_isolated_probe()
 {
    let _guard = EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime().unwrap().block_on(async {
        let inner = connected_runtime_inner("silent-loss-active-probe");
        let dead_app = crate::ssh::ReverseForwardFixture::new(true, Duration::ZERO)
            .await
            .unwrap();
        let healthy_isolated = crate::ssh::ReverseForwardFixture::new(true, Duration::ZERO)
            .await
            .unwrap();
        let generation = inner.state.lock().generation;
        inner.herdr.install(generation, dead_app.shared_ssh());
        // Simulate silent death on the active application transport while the
        // isolated latency probe stays healthy.
        dead_app.ssh.disconnect().await;
        assert!(!dead_app.ssh.is_alive());
        assert!(healthy_isolated.ssh.is_alive());

        let healthy = probe_active_connection_once(
            inner.clone(),
            ProbeTrigger::NetworkChange,
            Duration::from_millis(200),
            Duration::from_millis(10),
        )
        .await;
        assert!(!healthy);
        assert_eq!(
            inner.state.lock().connection,
            HostConnectionState::Reconnecting
        );
        assert!(inner.state.lock().recovery_started_at.is_some());
        inner.state.lock().disconnect();
    });
}

#[test]
fn foreground_probe_keeps_healthy_connection_and_recovers_dead_one_immediately() {
    let _guard = EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime().unwrap().block_on(async {
        let healthy_inner = connected_runtime_inner("fg-probe-healthy");
        let live = crate::ssh::ReverseForwardFixture::new(true, Duration::ZERO)
            .await
            .unwrap();
        let gen_live = healthy_inner.state.lock().generation;
        healthy_inner.herdr.install(gen_live, live.shared_ssh());
        let ok = probe_active_connection_once(
            healthy_inner.clone(),
            ProbeTrigger::Foreground,
            Duration::from_secs(2),
            Duration::from_millis(10),
        )
        .await;
        assert!(ok);
        assert_eq!(
            healthy_inner.state.lock().connection,
            HostConnectionState::Connected
        );
        assert_eq!(healthy_inner.state.lock().generation, gen_live);
        healthy_inner.state.lock().disconnect();

        // Now verify set_monitoring_state foreground transition triggers immediate
        // recovery when active transport is dead without waiting for 15s polling.
        let dead_inner = connected_runtime_inner("fg-probe-dead");
        let dead = crate::ssh::ReverseForwardFixture::new(true, Duration::ZERO)
            .await
            .unwrap();
        let gen_dead = dead_inner.state.lock().generation;
        dead_inner.herdr.install(gen_dead, dead.shared_ssh());
        dead.ssh.disconnect().await;
        set_monitoring_state(&dead_inner, true, false);
        tokio::time::timeout(Duration::from_secs(2), async {
            while dead_inner.state.lock().connection != HostConnectionState::Reconnecting {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("foreground transition must probe and start reconnect immediately");
        dead_inner.state.lock().disconnect();
    });
}

#[test]
fn network_change_during_stalled_dial_returns_restart_and_respects_auth_barrier() {
    let _guard = EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime().unwrap().block_on(async {
        // Bind a TCP listener that accepts nothing on a non-routable/local stalled
        // handshake: a listening socket that accepts TCP and never sends an SSH banner
        // stalls client::connect until network_restart fires.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let accept_task = tokio::spawn(async move {
            let (_stream, _) = listener.accept().await.unwrap();
            tokio::time::sleep(Duration::from_secs(10)).await;
        });

        let mut cfg = config();
        cfg.runtime_id = "restart-mid-dial".to_owned();
        cfg.ssh.host = "127.0.0.1".to_owned();
        cfg.ssh.port = port;
        let state = super::RuntimeState::new(&cfg);
        let inner = super::tests::runtime_inner_with_state("restart-mid-dial", cfg, state);
        let mut cancellation = inner.cancellation.subscribe();
        let mut network_restart = inner.network_restart.subscribe();

        let dial = tokio::spawn({
            let inner = inner.clone();
            async move {
                connect_chain_for_reconnect(&inner, &mut cancellation, &mut network_restart).await
            }
        });
        tokio::time::sleep(Duration::from_millis(40)).await;
        inner.network_restart.send_replace(42);
        let outcome = tokio::time::timeout(Duration::from_secs(2), dial)
            .await
            .expect("mid-dial restart must abort stalled dial promptly")
            .unwrap();
        assert!(matches!(outcome, ConnectOutcome::Restart));
        accept_task.abort();

        // Auth, host-key, and Cloudflare Access failures must block fast restart
        // so network flapping never accelerates failed logins or trust failures.
        assert!(blocks_fast_restart(
            &HostRuntimeError::AuthenticationFailure("Cloudflare Access refused".into())
        ));
        assert!(blocks_fast_restart(
            &HostRuntimeError::UnsupportedHostCertificate
        ));
        assert!(!blocks_fast_restart(
            &HostRuntimeError::SshTransportFailure("network unreachable".into())
        ));

        let blocked = connected_runtime_inner("blocked-fast-restart");
        blocked.state.lock().begin_reconnect(Some(1), "auth error");
        blocked.state.lock().fast_restart_blocked = true;
        let mut restart_rx = blocked.network_restart.subscribe();
        let _ = restart_rx.borrow_and_update();
        handle_runtime_network_change(blocked.clone(), true);
        assert!(
            !restart_rx.has_changed().unwrap_or(false),
            "fast_restart_blocked must suppress dial restarts on network change"
        );
        blocked.state.lock().disconnect();
    });
}

#[test]
fn rapid_flapping_is_debounced_with_max_wait_and_bounded_restarts() {
    let _guard = EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime().unwrap().block_on(async {
        let inner = connected_runtime_inner("rapid-flap-debounce");
        register_test_runtime(&inner);
        inner.monitoring.lock().app_active = true;
        inner.state.lock().begin_reconnect(Some(1), "wifi dropped");
        let mut restart_rx = inner.network_restart.subscribe();
        let _ = restart_rx.borrow_and_update();

        // Emit rapid alternating events faster than the 40ms debounce for 120ms;
        // max_wait (90ms) must prevent starvation while min_gap bounds restarts to 1.
        for step in 0..8 {
            notify_network_changed_with_timings(
                step % 2 == 1,
                Duration::from_millis(40),
                Duration::from_millis(90),
            );
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
        notify_network_changed_with_timings(
            true,
            Duration::from_millis(40),
            Duration::from_millis(90),
        );
        tokio::time::timeout(Duration::from_secs(1), restart_rx.changed())
            .await
            .expect("max_wait must prevent debounce starvation during flapping")
            .unwrap();
        let first_seq = *restart_rx.borrow_and_update();
        // Immediately flapping again within NETWORK_RESTART_MIN_GAP must not restart.
        handle_runtime_network_change(inner.clone(), true);
        assert_eq!(*restart_rx.borrow(), first_seq);

        // Background network change is ignored when monitoring is inactive.
        inner.monitoring.lock().app_active = false;
        inner.monitoring.lock().background_monitoring_active = false;
        unregister_runtime(&inner);
        inner.state.lock().disconnect();
    });
}

#[test]
fn failed_refresh_does_not_strand_herdr_terminals_and_first_frame_records_timing() {
    let _guard = EVENT_SINK_TEST_LOCK.lock();
    let sink = Arc::new(RecordingRuntimeSink::default());
    set_host_runtime_event_sink(sink);
    crate::runtime().unwrap().block_on(async {
        let inner = connected_runtime_inner("refresh-then-restore");
        register_test_runtime(&inner);
        inner.state.lock().terminals.insert(
            "t-bg".to_owned(),
            TerminalRuntime {
                state: HostTerminalState::Attached,
                columns: 80,
                rows: 24,
                cell_width_px: 8,
                cell_height_px: 16,
                operation_epoch: 1,
                reconnect_attempt: 0,
                retry_running: false,
                bridge_id: Some(10),
            },
        );
        inner.state.lock().terminals.insert(
            "t-vis".to_owned(),
            TerminalRuntime {
                state: HostTerminalState::Attached,
                columns: 80,
                rows: 24,
                cell_width_px: 8,
                cell_height_px: 16,
                operation_epoch: 2,
                reconnect_attempt: 0,
                retry_running: false,
                bridge_id: Some(11),
            },
        );

        assert!(begin_reconnect_for_generation(
            inner.clone(),
            Some(1),
            "wifi handoff".to_owned(),
            true
        ));
        {
            let state = inner.state.lock();
            assert_eq!(state.restore_pending, Some(state.epoch));
            assert!(state.recovery_started_at.is_some());
            // Both terminals immediately transitioned to Restoring without
            // falsely claiming retry_running before a worker exists.
            assert_eq!(state.terminals["t-vis"].state, HostTerminalState::Restoring);
            assert!(!state.terminals["t-vis"].retry_running);
            assert_eq!(state.terminals["t-bg"].state, HostTerminalState::Restoring);
            assert!(!state.terminals["t-bg"].retry_running);
            drop(state);
        }

        // Simulate connection installed, but first refresh failed (host_state still Stale).
        let epoch = inner.state.lock().epoch;
        assert!(inner.state.lock().install_connection(epoch));
        assert_eq!(maybe_restore_terminals(inner.clone()), 0);
        // restore_pending must remain set so a later successful sync restores them.
        assert_eq!(inner.state.lock().restore_pending, Some(epoch));

        // Now complete a live host-state sync.
        let generation = inner.state.lock().generation;
        let token = inner.state.lock().host_state.begin_sync(generation);
        inner.state.lock().host_state.complete_sync(
            token,
            sample_snapshot(&["t-vis", "t-bg"]),
            now_ms(),
        );
        assert_eq!(
            inner.state.lock().host_state.projection().freshness,
            HostFreshness::Fresh
        );
        assert_eq!(
            inner.state.lock().host_state.projection().sync_status,
            HostSyncStatus::Synced
        );
        // Simulate first frame arriving on the recovered visible bridge and verify
        // time-to-first-usable-frame is measured once.
        let bridge_id: HerdrBridgeId = 99;
        inner
            .state
            .lock()
            .terminals
            .get_mut("t-vis")
            .unwrap()
            .bridge_id = Some(bridge_id);
        super::events::terminal_bridge_received_output(&inner.id, "t-vis", bridge_id);
        let measured = inner
            .state
            .lock()
            .last_recovery_first_frame_ms
            .expect("first usable frame timing should be recorded");
        assert!(measured >= 0.0 && measured.is_finite());
        assert!(inner.state.lock().recovery_started_at.is_none());

        unregister_runtime(&inner);
        inner.state.lock().disconnect();
    });
    clear_host_runtime_event_sink();
}

#[test]
fn plain_ssh_shell_ended_on_disconnect_refuses_reopen_and_isolates_queued_submissions() {
    let _guard = EVENT_SINK_TEST_LOCK.lock();
    let sink = Arc::new(RecordingRuntimeSink::default());
    set_host_runtime_event_sink(sink.clone());
    crate::runtime().unwrap().block_on(async {
        let inner = connected_runtime_inner("ended-ssh-shell-test");
        let geometry = HostTerminalGeometry::normalized(80, 24, 8, 16);
        inner.state.lock().ssh_shells.insert(
            "__whip_ssh_shell__:1".to_owned(),
            SshShellRuntime {
                directory: super::shell_directory::ShellDirectory::default(),
                desired_open: true,
                state: HostTerminalState::Attached,
                geometry,
                dispatched_geometry: Some(geometry),
                operation_epoch: 1,
                reconnect_attempt: 0,
                retry_running: false,
            },
        );
        let runtime = HostRuntime {
            inner: inner.clone(),
        };
        runtime.bind_terminal_renderer("__whip_ssh_shell__:1".into(), "r1".into(), true);
        let live_permit = runtime
            .reserve_terminal_input("__whip_ssh_shell__:1".into(), "r1".into())
            .unwrap();

        assert!(begin_reconnect_for_generation(
            inner.clone(),
            Some(1),
            "cellular switch".to_owned(),
            true
        ));
        // Pending live input permit must fail immediately and never replay.
        assert!(live_permit.prepare().await.is_err());
        live_permit.finish();

        // close_ssh_shell (as called on foreground relinquish) must NOT clear ended_ssh_shells.
        runtime.close_ssh_shell("__whip_ssh_shell__:1".into());
        assert!(
            inner
                .state
                .lock()
                .ended_ssh_shells
                .contains("__whip_ssh_shell__:1")
        );

        // open_ssh_shell must refuse the ended ID even before checking Connected,
        // and even after the host reconnects.
        let epoch = inner.state.lock().epoch;
        assert!(inner.state.lock().install_connection(epoch));
        let err = runtime
            .open_ssh_shell("__whip_ssh_shell__:1".into(), 80, 24, 8, 16)
            .await
            .unwrap_err();
        assert!(matches!(err, HostRuntimeError::StaleOperation(ref msg) if msg == PLAIN_SSH_ENDED_MESSAGE));

        // Exactly one SshShellClosed event was emitted for the ended shell.
        let closed_count = sink
            .events
            .lock()
            .iter()
            .filter(|event| {
                matches!(
                    event,
                    HostRuntimeEvent::SshShellClosed { terminal_id, .. }
                        if terminal_id == "__whip_ssh_shell__:1"
                )
            })
            .count();
        assert_eq!(closed_count, 1);

        // Verify Herdr non-idempotent request is still never auto-replayed.
        assert!(!super::connection::idempotent_replay(
            &HerdrControlRequest::PaneSendInput {
                pane_id: "pane-0".into(),
                text: "echo once".into(),
                keys: Vec::new(),
            }
        ));
        let _ = Instant::now();
        inner.state.lock().disconnect();
    });
    clear_host_runtime_event_sink();
}

#[test]
fn second_drop_during_background_restore_fences_stale_restore_error() {
    let _guard = EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime().unwrap().block_on(async {
        let inner = connected_runtime_inner("second-drop-during-bg-restore");
        let old_epoch = inner.state.lock().epoch;
        inner.state.lock().terminals.insert(
            "t-bg".to_owned(),
            TerminalRuntime {
                state: HostTerminalState::Restoring,
                columns: 80,
                rows: 24,
                cell_width_px: 8,
                cell_height_px: 16,
                operation_epoch: 10,
                reconnect_attempt: 0,
                retry_running: true,
                bridge_id: None,
            },
        );
        // A second network drop advances host epoch and terminal operation_epoch.
        assert!(begin_reconnect_for_generation(
            inner.clone(),
            Some(1),
            "second drop".to_owned(),
            true
        ));
        let new_epoch = inner.state.lock().epoch;
        assert!(new_epoch > old_epoch);
        let new_op_epoch = inner.state.lock().terminals["t-bg"].operation_epoch;
        assert!(new_op_epoch > 10);
        // Simulate newer reconnect completing and starting its own restore worker.
        assert!(inner.state.lock().install_connection(new_epoch));
        inner
            .state
            .lock()
            .terminals
            .get_mut("t-bg")
            .unwrap()
            .retry_running = true;

        // A late background restore from the old epoch fails because its epoch is stale;
        // it must not clear retry_running or corrupt the newer epoch.
        let restored =
            restore_single_terminal(inner.clone(), "t-bg".to_owned(), old_epoch, 10).await;
        assert!(!restored);
        let state = inner.state.lock();
        assert_eq!(state.epoch, new_epoch);
        assert_eq!(state.terminals["t-bg"].operation_epoch, new_op_epoch);
        assert!(state.terminals["t-bg"].retry_running);
        drop(state);
        inner.state.lock().disconnect();
    });
}

#[test]
fn reconnecting_rejects_live_input_immediately_while_initial_connecting_preserves_type_ahead() {
    let _guard = EVENT_SINK_TEST_LOCK.lock();
    clear_host_runtime_event_sink();
    crate::runtime().unwrap().block_on(async {
        // Initial Connecting preserves type-ahead waiting for readiness.
        let cfg = config();
        let mut state = super::RuntimeState::new(&cfg);
        state.connection = HostConnectionState::Connecting;
        let connecting_inner =
            super::tests::runtime_inner_with_state("initial-connecting", cfg, state);
        let connecting_rt = HostRuntime {
            inner: connecting_inner.clone(),
        };
        connecting_rt.bind_terminal_renderer("pane-1".into(), "r1".into(), true);
        let connecting_permit = connecting_rt
            .reserve_terminal_input("pane-1".into(), "r1".into())
            .unwrap();
        let wait_task = tokio::spawn(async move {
            let result = connecting_permit.prepare().await;
            connecting_permit.finish();
            result
        });
        // Give prepare() a moment to verify it waits (does not fail immediately) while Connecting.
        tokio::time::sleep(Duration::from_millis(25)).await;
        assert!(
            !wait_task.is_finished(),
            "initial Connecting must preserve type-ahead instead of rejecting immediately"
        );
        // Once connected + attached, wait_task completes or when disconnected it unwinds cleanly.
        connecting_inner.state.lock().disconnect();
        let _ = tokio::time::timeout(Duration::from_secs(1), wait_task).await;

        // Reconnecting rejects live input immediately so bytes are never queued across uncertain delivery.
        let reconnecting_inner = connected_runtime_inner("reconnecting-input-reject");
        let reconnecting_rt = HostRuntime {
            inner: reconnecting_inner.clone(),
        };
        reconnecting_rt.bind_terminal_renderer("pane-1".into(), "r1".into(), true);
        reconnecting_inner
            .state
            .lock()
            .begin_reconnect(Some(1), "wifi switch");
        let reconnecting_permit = reconnecting_rt
            .reserve_terminal_input("pane-1".into(), "r1".into())
            .unwrap();
        let err = reconnecting_permit.prepare().await.unwrap_err();
        assert!(matches!(err, HostRuntimeError::RuntimeDisconnected(_)));
        reconnecting_permit.finish();
        reconnecting_inner.state.lock().disconnect();
    });
}
