//! Herdr Core event subscription lifecycle and host-state reconciliation.

use std::sync::Arc;
use std::time::{Duration, Instant};

use super::{
    EventSubscriptionRuntime, HostConnectionState, HostRuntime, HostRuntimeError, HostRuntimeEvent,
    MAX_RECONNECT_ATTEMPTS, RuntimeDiagnosticOperation, RuntimeInner, close_terminal_intent,
    control_request_inner, emit, emit_diagnostic, emit_host_state, ensure_herdr_server,
    is_transport_control_error, reconnect_delay, runtime_jitter, runtimes, schedule_terminal_retry,
};
use crate::herdr_api::{HerdrControlError, HerdrControlRequest, HerdrControlResult};
use crate::herdr_terminal::HerdrBridgeId;
use crate::host_state::{ApplyResult, HostStateSnapshot, SnapshotToken, now_ms};

pub(super) fn reconcile_control_result(
    inner: &Arc<RuntimeInner>,
    request: &HerdrControlRequest,
    result: &HerdrControlResult,
    pane_close_terminal_id: Option<&str>,
) {
    if matches!(result, HerdrControlResult::SessionSnapshot { .. })
        || matches!(request, HerdrControlRequest::PaneGet { .. })
    {
        return;
    }
    if matches!(result, HerdrControlResult::TabCreated { .. }) {
        // Core's create adapter has already inserted the terminal and acknowledged
        // the desktop document. Project that model, including its exact layout,
        // after the control's view lock is released. UI activation need not wait.
        super::core_projection::schedule(inner, false);
        return;
    }
    let outcome = {
        let mut state = inner.state.lock();
        let generation = state.generation;
        state
            .host_state
            .apply_control_result(generation, request, result)
    };
    if !matches!(outcome, ApplyResult::IgnoredStale) {
        emit_host_state(inner);
    }
    if matches!(request, HerdrControlRequest::PaneClose { .. })
        && matches!(result, HerdrControlResult::Ok)
        && !matches!(outcome, ApplyResult::IgnoredStale)
        && let Some(terminal_id) = pane_close_terminal_id
    {
        close_terminal_intent(inner, terminal_id.to_owned());
    }
    match outcome {
        ApplyResult::NeedsResync(reason) => schedule_state_resync(inner.clone(), reason),
        ApplyResult::Applied
            if matches!(
                request,
                HerdrControlRequest::WorkspaceCreate { .. }
                    | HerdrControlRequest::WorkspaceClose { .. }
                    | HerdrControlRequest::TabClose { .. }
                    | HerdrControlRequest::PaneSplit { .. }
            ) =>
        {
            schedule_state_resync(
                inner.clone(),
                "control result may have changed the pane event subscription set".to_owned(),
            );
        }
        ApplyResult::Applied | ApplyResult::IgnoredStale => {}
    }
}

pub(super) fn begin_host_state_sync(inner: &RuntimeInner) -> (u64, SnapshotToken) {
    let (connection_generation, token) = {
        let mut state = inner.state.lock();
        let generation = state.generation;
        let token = state.host_state.begin_sync(generation);
        drop(state);
        (generation, token)
    };
    emit_host_state(inner);
    (connection_generation, token)
}

pub(super) async fn request_host_state_snapshot(
    inner: Arc<RuntimeInner>,
    token: SnapshotToken,
) -> ApplyResult {
    let started_at = Instant::now();
    let response = control_request_inner(inner.clone(), HerdrControlRequest::SessionSnapshot).await;
    let response = match response {
        Err(error) if is_transport_control_error(&error) => {
            // Preserve the existing cold-connect behavior: retry the direct
            // stream-local channel once without repeating SSH authentication.
            control_request_inner(inner.clone(), HerdrControlRequest::SessionSnapshot).await
        }
        response => response,
    };
    let outcome = match response {
        Ok(HerdrControlResult::SessionSnapshot { snapshot }) => inner
            .state
            .lock()
            .host_state
            .complete_sync(token, snapshot, now_ms()),
        Ok(_) => inner.state.lock().host_state.fail_sync(
            token,
            "Herdr returned an unexpected result for session.snapshot".to_owned(),
        ),
        Err(error) => inner
            .state
            .lock()
            .host_state
            .fail_sync(token, error.to_string()),
    };
    emit_host_state(&inner);
    super::log_lifecycle(format_args!(
        "tab-benchmark phase=snapshot runtime={} backend=core duration_ms={:.3} outcome={outcome:?}",
        inner.id,
        started_at.elapsed().as_secs_f64() * 1000.0
    ));
    outcome
}

pub(super) async fn reconcile_host_state_subscription(
    inner: Arc<RuntimeInner>,
    connection_generation: u64,
    outcome: ApplyResult,
) {
    if matches!(outcome, ApplyResult::Applied)
        && inner.state.lock().generation == connection_generation
        && event_subscription_needs_update(&inner)
    {
        let (reconciliation_generation, reconciliation_token) = begin_host_state_sync(&inner);
        match start_or_update_state_events(inner.clone()).await {
            Ok(()) => {
                let reconciliation =
                    request_host_state_snapshot(inner.clone(), reconciliation_token).await;
                if matches!(reconciliation, ApplyResult::Applied)
                    && inner.state.lock().generation == reconciliation_generation
                    && event_subscription_needs_update(&inner)
                {
                    schedule_state_resync(
                        inner,
                        "pane subscription set changed during snapshot reconciliation".to_owned(),
                    );
                }
            }
            Err(error) => {
                let reason = error.to_string();
                inner
                    .state
                    .lock()
                    .host_state
                    .fail_sync(reconciliation_token, reason.clone());
                event_subscription_start_failed(inner, reason);
            }
        }
    }
}

pub(super) fn event_subscription_needs_update(inner: &RuntimeInner) -> bool {
    let state = inner.state.lock();
    let pane_ids = state.host_state.pane_ids();
    state
        .event
        .as_ref()
        .is_none_or(|event| event.pane_ids != pane_ids || event.retry_running)
}

pub(super) fn event_subscription_start_failed(inner: Arc<RuntimeInner>, reason: String) {
    inner
        .state
        .lock()
        .host_state
        .mark_needs_resync(format!("event subscription unavailable: {reason}"));
    emit_host_state(&inner);
    emit(HostRuntimeEvent::EventSubscriptionClosed {
        runtime_id: inner.id.clone(),
        reason: reason.clone(),
    });
    schedule_event_retry(inner, reason);
}

pub(super) fn shared_host_state_sync(
    requested: &HostStateSnapshot,
    current: &HostStateSnapshot,
) -> bool {
    // Concurrent consumers share a completed sync for this connection. A gap or
    // a new generation still requires reconciliation rather than cached reuse.
    current.connection_generation == requested.connection_generation
        && (current.sync_generation != requested.sync_generation
            || requested.sync_status == crate::host_state::HostSyncStatus::Syncing)
        && (current.sync_status == crate::host_state::HostSyncStatus::Error
            || (current.sync_status == crate::host_state::HostSyncStatus::Synced
                && current.freshness == crate::host_state::HostFreshness::Fresh
                && !current.needs_resync))
}

pub(super) async fn refresh_host_state_inner(inner: Arc<RuntimeInner>) -> HostStateSnapshot {
    let requested = inner.state.lock().host_state.projection();
    let refresh = inner.host_state_refresh.lock().await;
    let current = inner.state.lock().host_state.projection();
    if shared_host_state_sync(&requested, &current) {
        drop(refresh);
        let _ = super::maybe_restore_terminals(inner);
        return current;
    }
    if !inner.config.herdr_enabled {
        let mut state = inner.state.lock();
        let generation = state.generation;
        state.host_state.plain_ssh_connected(generation);
        drop(state);
        emit_host_state(&inner);
        return inner.state.lock().host_state.projection();
    }
    if let Err(error) = ensure_herdr_server(&inner).await {
        let (_, token) = begin_host_state_sync(&inner);
        inner
            .state
            .lock()
            .host_state
            .fail_sync(token, error.to_string());
        emit_host_state(&inner);
        return inner.state.lock().host_state.projection();
    }

    let (connection_generation, token) = begin_host_state_sync(&inner);
    if event_subscription_needs_update(&inner)
        && let Err(error) = start_or_update_state_events(inner.clone()).await
    {
        event_subscription_start_failed(inner.clone(), error.to_string());
    }
    let outcome = request_host_state_snapshot(inner.clone(), token).await;
    reconcile_host_state_subscription(inner.clone(), connection_generation, outcome).await;
    let _ = super::maybe_restore_terminals(inner.clone());
    inner.state.lock().host_state.projection()
}

pub(super) fn schedule_state_resync(inner: Arc<RuntimeInner>, reason: String) {
    let should_spawn = inner.state.lock().host_state.request_resync(reason);
    if !should_spawn {
        return;
    }
    if let Ok(runtime) = crate::runtime() {
        runtime.spawn(async move {
            tokio::time::sleep(Duration::from_millis(250)).await;
            let should_refresh = {
                let mut state = inner.state.lock();
                state.connection == HostConnectionState::Connected
                    && !state.explicit_disconnect
                    && state.host_state.take_resync_request()
            };
            if should_refresh {
                let _ = refresh_host_state_inner(inner).await;
            }
        });
    }
}

pub(crate) fn event_subscription_closed(client_key: &str, reason: String) -> bool {
    let runtime = runtimes().read().get(client_key).cloned();
    let Some(runtime) = runtime else { return false };
    let state = runtime.state.lock();
    if state.event.is_none() || state.connection != HostConnectionState::Connected {
        return true;
    }
    drop(state);
    schedule_state_resync(
        runtime.clone(),
        format!("event subscription closed: {reason}"),
    );
    emit_host_state(&runtime);
    emit(HostRuntimeEvent::EventSubscriptionClosed {
        runtime_id: runtime.id.clone(),
        reason: reason.clone(),
    });
    schedule_event_retry(runtime, reason);
    true
}

pub(crate) fn core_state_changed(client_key: &str, revision: u64, machines_changed: bool) {
    let runtime = runtimes().read().get(client_key).cloned();
    let Some(runtime) = runtime else {
        return;
    };
    if runtime.herdr.revision() != revision
        || runtime.state.lock().connection != HostConnectionState::Connected
    {
        return;
    }
    super::core_attention::schedule(&runtime);
    super::core_projection::schedule(&runtime, machines_changed);
}

pub(crate) fn terminal_bridge_closed(
    client_key: &str,
    terminal_id: &str,
    bridge_id: HerdrBridgeId,
    reason: String,
    exited: bool,
) -> bool {
    let runtime = runtimes().read().get(client_key).cloned();
    let Some(runtime) = runtime else { return false };
    let mut state = runtime.state.lock();
    if state.connection != HostConnectionState::Connected {
        return true;
    }
    if exited {
        // CLOSE belongs to this attachment only. A late frame must never
        // retire a replacement bridge at the same terminal address.
        if state.terminals.get(terminal_id).and_then(|t| t.bridge_id) != Some(bridge_id) {
            return true;
        }
        let generation = state.generation;
        state.terminals.remove(terminal_id);
        state.terminal_admission.remove(terminal_id);
        state.terminal_dispatched_geometries.remove(terminal_id);
        state.terminal_kitty_keyboard_report_all.remove(terminal_id);
        drop(state);
        runtime.terminal_settled.notify_waiters();
        emit(HostRuntimeEvent::TerminalExited {
            runtime_id: runtime.id.clone(),
            terminal_id: terminal_id.to_owned(),
            generation,
        });
        return true;
    }
    drop(state);
    schedule_terminal_retry(runtime, terminal_id.to_owned(), Some(bridge_id), reason);
    true
}

/// Output proves the bridge works, so its next loss gets a full retry budget.
/// Output from a replaced bridge says nothing about the current one.
pub(crate) fn terminal_bridge_received_output(
    client_key: &str,
    terminal_id: &str,
    bridge_id: HerdrBridgeId,
) {
    let runtime = runtimes().read().get(client_key).cloned();
    let Some(runtime) = runtime else { return };
    let first_frame_ms = {
        let mut state = runtime.state.lock();
        let mut measured = None;
        if let Some(terminal) = state.terminals.get_mut(terminal_id)
            && terminal.bridge_id == Some(bridge_id)
        {
            terminal.reconnect_attempt = 0;
            if let Some(started_at) = state.recovery_started_at.take() {
                let elapsed = started_at.elapsed().as_secs_f64() * 1000.0;
                state.last_recovery_first_frame_ms = Some(elapsed);
                measured = Some(elapsed);
            }
        }
        drop(state);
        measured
    };
    if let Some(duration_ms) = first_frame_ms {
        super::log_lifecycle(format_args!(
            "recovery-first-frame runtime={} terminal={} duration_ms={duration_ms:.3}",
            runtime.id, terminal_id
        ));
    }
}

pub(super) async fn start_desired_events(
    inner: Arc<RuntimeInner>,
    epoch: u64,
) -> Result<(), HerdrControlError> {
    let (pane_count, operation_epoch) = inner
        .state
        .lock()
        .event
        .as_ref()
        .map(|event| (event.pane_ids.len(), event.operation_epoch))
        .ok_or_else(|| {
            HerdrControlError::TransportDisconnected(
                "event subscription is not requested".to_owned(),
            )
        })?;
    let started_at = Instant::now();
    let result = inner.herdr.core().await.map(|_| ());
    super::log_lifecycle(format_args!(
        "tab-benchmark phase=subscription runtime={} backend=core duration_ms={:.3} panes={} success={}",
        inner.id,
        started_at.elapsed().as_secs_f64() * 1000.0,
        pane_count,
        result.is_ok()
    ));
    result?;
    let stale = {
        let state = inner.state.lock();
        state.epoch != epoch
            || state
                .event
                .as_ref()
                .is_none_or(|event| event.operation_epoch != operation_epoch)
    };
    if stale {
        return Err(HerdrControlError::TransportDisconnected(
            "stale event subscription completed after replacement".to_owned(),
        ));
    }
    Ok(())
}

pub(super) async fn start_or_update_state_events(
    inner: Arc<RuntimeInner>,
) -> Result<(), HerdrControlError> {
    ensure_herdr_server(&inner)
        .await
        .map_err(|error| HerdrControlError::TransportDisconnected(error.to_string()))?;
    let (epoch, changed) = {
        let mut state = inner.state.lock();
        let pane_ids = state.host_state.pane_ids();
        if state
            .event
            .as_ref()
            .is_some_and(|event| event.pane_ids == pane_ids && !event.retry_running)
        {
            (state.epoch, false)
        } else {
            let operation_epoch = state
                .event
                .as_ref()
                .map_or(1, |event| event.operation_epoch.wrapping_add(1));
            state.event = Some(EventSubscriptionRuntime {
                pane_ids,
                operation_epoch,
                retry_running: false,
            });
            (state.epoch, true)
        }
    };
    if !changed {
        return Ok(());
    }
    start_desired_events(inner, epoch).await
}

pub(super) fn schedule_event_retry(inner: Arc<RuntimeInner>, reason: String) {
    let (epoch, operation_epoch) = {
        let mut state = inner.state.lock();
        let epoch = state.epoch;
        let explicit_disconnect = state.explicit_disconnect;
        let Some(event) = state.event.as_mut() else {
            return;
        };
        if event.retry_running || explicit_disconnect {
            return;
        }
        event.retry_running = true;
        let operation_epoch = event.operation_epoch;
        drop(state);
        (epoch, operation_epoch)
    };
    if let Ok(runtime) = crate::runtime() {
        runtime.spawn(async move {
            let started_at = Instant::now();
            let mut last_error = reason;
            for attempt in 1..=MAX_RECONNECT_ATTEMPTS {
                let delay = reconnect_delay(attempt, runtime_jitter(&inner, attempt));
                tokio::time::sleep(Duration::from_millis(delay)).await;
                {
                    let state = inner.state.lock();
                    if state.epoch != epoch
                        || state.explicit_disconnect
                        || state
                            .event
                            .as_ref()
                            .is_none_or(|event| event.operation_epoch != operation_epoch)
                    {
                        return;
                    }
                }
                match start_desired_events(inner.clone(), epoch).await {
                    Ok(()) => {
                        let generation = {
                            let mut state = inner.state.lock();
                            if let Some(event) = state.event.as_mut() {
                                event.retry_running = false;
                            }
                            state.generation
                        };
                        emit(HostRuntimeEvent::EventSubscriptionRestored {
                            runtime_id: inner.id.clone(),
                            generation,
                        });
                        emit_diagnostic(
                            &inner,
                            RuntimeDiagnosticOperation::EventStreamRecovery,
                            started_at,
                            None,
                            None,
                            None,
                        );
                        schedule_state_resync(
                            inner.clone(),
                            "event subscription restarted after a delivery gap".to_owned(),
                        );
                        return;
                    }
                    Err(error) => last_error = error.to_string(),
                }
            }
            if let Some(event) = inner.state.lock().event.as_mut() {
                event.retry_running = false;
            }
            emit(HostRuntimeEvent::EventSubscriptionClosed {
                runtime_id: inner.id.clone(),
                reason: last_error.clone(),
            });
            emit_diagnostic(
                &inner,
                RuntimeDiagnosticOperation::EventStreamRecovery,
                started_at,
                None,
                None,
                Some(last_error),
            );
        });
    }
}

#[uniffi::export]
impl HostRuntime {
    pub async fn refresh_state(&self) -> Result<HostStateSnapshot, HostRuntimeError> {
        let inner = self.inner.clone();
        crate::runtime()
            .map_err(HostRuntimeError::SshTransportFailure)?
            .spawn(async move {
                if inner.state.lock().connection != HostConnectionState::Connected {
                    return Err(HostRuntimeError::RuntimeDisconnected(
                        "host runtime is not connected".to_owned(),
                    ));
                }
                Ok(refresh_host_state_inner(inner).await)
            })
            .await
            .map_err(|error| {
                HostRuntimeError::SshTransportFailure(format!(
                    "host state refresh task failed: {error}"
                ))
            })?
    }
}
