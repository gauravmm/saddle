//! Process-owned health monitoring, OS network-change debouncing, and
//! immediate active-connection probing on network or foreground transitions.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use parking_lot::Mutex;

use super::{
    HostConnectionState, HostRuntimeEvent, RuntimeInner, begin_reconnect,
    begin_reconnect_for_generation, clear_latency_transport_for_generation, emit, log_lifecycle,
    measure_application_latency_inner, measure_host_latency_inner, refresh_host_state_inner,
    runtimes,
};

static BACKGROUND_MONITORING_ACTIVE: AtomicBool = AtomicBool::new(false);
// Hint only: defaults to true and never blocks dialling on a missed callback.
static NETWORK_AVAILABLE: AtomicBool = AtomicBool::new(true);
static NETWORK_RESTART_SEQ: AtomicU64 = AtomicU64::new(1);
static NETWORK_DEBOUNCE: OnceLock<Mutex<NetworkDebounceState>> = OnceLock::new();

const MONITOR_TICK: Duration = Duration::from_secs(1);
const HEALTH_INTERVAL: Duration = Duration::from_secs(15);
const RECONCILE_INTERVAL: Duration = Duration::from_secs(120);
const VISIBLE_LATENCY_INTERVAL: Duration = Duration::from_secs(3);
const RECOVERY_FAILURE_THRESHOLD: u32 = 3;

const NETWORK_DEBOUNCE_DELAY: Duration = Duration::from_millis(200);
const NETWORK_DEBOUNCE_MAX_WAIT: Duration = Duration::from_millis(600);
const NETWORK_RESTART_MIN_GAP: Duration = Duration::from_millis(1000);
const FAST_ACTIVE_PROBE_TIMEOUT: Duration = Duration::from_millis(2500);
const FAST_ACTIVE_PROBE_CONFIRM_DELAY: Duration = Duration::from_millis(250);
const NETWORK_FOLLOWUP_PROBE_DELAY: Duration = Duration::from_millis(1500);

#[derive(Debug, Default)]
struct NetworkDebounceState {
    worker_running: bool,
    pending_since: Option<Instant>,
    last_event_at: Option<Instant>,
    latest_available: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ProbeTrigger {
    NetworkChange,
    Foreground,
    NetworkFollowUp,
}

impl ProbeTrigger {
    fn label(self) -> &'static str {
        match self {
            Self::NetworkChange => "network change",
            Self::Foreground => "foreground transition",
            Self::NetworkFollowUp => "post-handoff follow-up",
        }
    }
}

#[derive(Debug, Default)]
pub(super) struct MonitoringState {
    pub(super) app_active: bool,
    pub(super) background_monitoring_active: bool,
    pub(super) hosts_visible: bool,
    worker_running: bool,
    latency_failures: u32,
    probe_in_flight: bool,
    reprobe_trigger: Option<ProbeTrigger>,
    last_dial_restart: Option<Instant>,
    followup_generation: u64,
}

impl MonitoringState {
    pub(super) fn health_enabled(&self) -> bool {
        self.app_active || self.background_monitoring_active
    }

    fn visible_latency_enabled(&self) -> bool {
        self.app_active && self.hosts_visible
    }
}

fn network_debounce() -> &'static Mutex<NetworkDebounceState> {
    NETWORK_DEBOUNCE.get_or_init(|| Mutex::new(NetworkDebounceState::default()))
}

// Called by Android (ConnectivityManager) and iOS (NWPathMonitor) native
// observers on network transitions. No IP addresses or interface names cross
// this boundary or enter diagnostics.
#[unsafe(no_mangle)]
pub extern "C" fn whip_notify_network_changed(available: bool) {
    notify_network_changed(available);
}

pub(crate) fn notify_network_changed(available: bool) {
    notify_network_changed_with_timings(
        available,
        NETWORK_DEBOUNCE_DELAY,
        NETWORK_DEBOUNCE_MAX_WAIT,
    );
}

pub(super) fn notify_network_changed_with_timings(
    available: bool,
    debounce: Duration,
    max_wait: Duration,
) {
    NETWORK_AVAILABLE.store(available, Ordering::Release);
    let now = Instant::now();
    let spawn_worker = {
        let mut state = network_debounce().lock();
        state.latest_available = available;
        state.last_event_at = Some(now);
        if state.pending_since.is_none() {
            state.pending_since = Some(now);
        }
        if state.worker_running {
            false
        } else {
            state.worker_running = true;
            true
        }
    };
    if !spawn_worker {
        return;
    }
    let Ok(runtime) = crate::runtime() else {
        network_debounce().lock().worker_running = false;
        return;
    };
    runtime.spawn(async move {
        loop {
            let sleep_for = {
                let mut state = network_debounce().lock();
                let (Some(first), Some(last)) = (state.pending_since, state.last_event_at) else {
                    state.worker_running = false;
                    return;
                };
                let trailing_deadline = last + debounce;
                let max_deadline = first + max_wait;
                let deadline = trailing_deadline.min(max_deadline);
                let now = Instant::now();
                if now >= deadline {
                    let available = state.latest_available;
                    state.pending_since = None;
                    state.last_event_at = None;
                    drop(state);
                    dispatch_network_change(available);
                    continue;
                }
                deadline.saturating_duration_since(now)
            };
            tokio::time::sleep(sleep_for).await;
        }
    });
}

fn dispatch_network_change(available: bool) {
    let registered: Vec<_> = runtimes().read().values().cloned().collect();
    log_lifecycle(format_args!(
        "OS network changed: available={available} runtimes={}",
        registered.len()
    ));
    for inner in registered {
        if inner.state.lock().explicit_disconnect {
            continue;
        }
        if !inner.monitoring.lock().health_enabled() {
            continue;
        }
        handle_runtime_network_change(inner, available);
    }
}

pub(super) fn handle_runtime_network_change(inner: Arc<RuntimeInner>, available: bool) {
    if !available {
        // Available=false is only a hint; do not probe or trigger reconnects
        // while the OS reports no active path.
        return;
    }
    let (connection, fast_restart_blocked) = {
        let state = inner.state.lock();
        (state.connection, state.fast_restart_blocked)
    };
    match connection {
        HostConnectionState::Connected => {
            trigger_active_probe(inner, ProbeTrigger::NetworkChange);
        }
        HostConnectionState::Reconnecting => {
            inner.reconnect_wakeup.notify_one();
            if !fast_restart_blocked {
                let should_restart = {
                    let mut monitoring = inner.monitoring.lock();
                    let now = Instant::now();
                    if monitoring
                        .last_dial_restart
                        .is_none_or(|last| now.duration_since(last) >= NETWORK_RESTART_MIN_GAP)
                    {
                        monitoring.last_dial_restart = Some(now);
                        true
                    } else {
                        false
                    }
                };
                if should_restart {
                    let seq = NETWORK_RESTART_SEQ.fetch_add(1, Ordering::Relaxed);
                    inner.network_restart.send_replace(seq);
                }
            }
        }
        _ => {}
    }
}

pub(super) fn trigger_active_probe(inner: Arc<RuntimeInner>, trigger: ProbeTrigger) {
    if !NETWORK_AVAILABLE.load(Ordering::Acquire) && trigger != ProbeTrigger::Foreground {
        return;
    }
    let start = {
        let mut monitoring = inner.monitoring.lock();
        if monitoring.probe_in_flight {
            // Preserve the higher-priority trigger so a foreground or network
            // change arriving mid-probe triggers one coalesced follow-up.
            if monitoring.reprobe_trigger != Some(ProbeTrigger::NetworkChange) {
                monitoring.reprobe_trigger = Some(trigger);
            }
            false
        } else {
            monitoring.probe_in_flight = true;
            true
        }
    };
    if !start {
        return;
    }
    let Ok(runtime) = crate::runtime() else {
        inner.monitoring.lock().probe_in_flight = false;
        return;
    };
    runtime.spawn(async move {
        let mut current = trigger;
        loop {
            probe_active_connection_once(
                inner.clone(),
                current,
                FAST_ACTIVE_PROBE_TIMEOUT,
                FAST_ACTIVE_PROBE_CONFIRM_DELAY,
            )
            .await;
            let next = {
                let mut monitoring = inner.monitoring.lock();
                if let Some(pending) = monitoring.reprobe_trigger.take() {
                    Some(pending)
                } else {
                    monitoring.probe_in_flight = false;
                    None
                }
            };
            let Some(next) = next else {
                return;
            };
            current = next;
        }
    });
}

pub(super) async fn probe_active_connection_once(
    inner: Arc<RuntimeInner>,
    trigger: ProbeTrigger,
    timeout: Duration,
    confirm_delay: Duration,
) -> bool {
    let generation = {
        let state = inner.state.lock();
        if state.connection != HostConnectionState::Connected || state.explicit_disconnect {
            return false;
        }
        state.generation
    };
    let Some(ssh) = inner.herdr.installed_ssh() else {
        return false;
    };
    if !ssh.is_alive() {
        begin_reconnect_for_generation(
            inner,
            Some(generation),
            format!("active SSH transport closed on {}", trigger.label()),
            true,
        );
        return false;
    }
    let first = tokio::time::timeout(timeout, ssh.latency_ms()).await;
    let healthy = match first {
        Ok(Ok(_)) => true,
        first_err => {
            if !ssh.is_alive() {
                false
            } else {
                // Require two consecutive fast-probe failures so one slow ping
                // under heavy transfer traffic never drops a healthy connection
                // or terminates plain SSH shells.
                if !confirm_delay.is_zero() {
                    tokio::time::sleep(confirm_delay).await;
                }
                let still_current = {
                    let state = inner.state.lock();
                    state.connection == HostConnectionState::Connected
                        && state.generation == generation
                };
                if !still_current {
                    return false;
                }
                if !ssh.is_alive() {
                    false
                } else {
                    let second = tokio::time::timeout(timeout, ssh.latency_ms()).await;
                    match second {
                        Ok(Ok(_)) => true,
                        _ => {
                            let detail = match first_err {
                                Ok(Err(error)) => error.to_string(),
                                Err(_) => "active SSH probe timed out".to_owned(),
                                Ok(Ok(_)) => unreachable!(),
                            };
                            begin_reconnect_for_generation(
                                inner,
                                Some(generation),
                                format!(
                                    "active SSH probe failed twice on {}: {detail}",
                                    trigger.label()
                                ),
                                true,
                            );
                            return false;
                        }
                    }
                }
            }
        }
    };
    if !healthy {
        begin_reconnect_for_generation(
            inner,
            Some(generation),
            format!("active SSH transport died during {}", trigger.label()),
            true,
        );
        return false;
    }
    let needs_refresh = {
        let state = inner.state.lock();
        if state.connection != HostConnectionState::Connected || state.generation != generation {
            return false;
        }
        inner.config.herdr_enabled
            && (state.host_state.projection().needs_resync
                || state.host_state.projection().freshness
                    != crate::host_state::HostFreshness::Fresh)
    };
    inner.monitoring.lock().latency_failures = 0;
    if trigger == ProbeTrigger::NetworkChange {
        clear_latency_transport_for_generation(&inner, generation).await;
        schedule_network_followup_probe(&inner, generation);
    }
    if inner.config.herdr_enabled && inner.herdr.check_downstreams().await {
        super::core_projection::schedule(&inner, true);
    }
    if needs_refresh {
        let _ = refresh_host_state_inner(inner).await;
    }
    true
}

fn schedule_network_followup_probe(inner: &Arc<RuntimeInner>, generation: u64) {
    let seq = {
        let mut monitoring = inner.monitoring.lock();
        monitoring.followup_generation = monitoring.followup_generation.wrapping_add(1);
        monitoring.followup_generation
    };
    let weak = Arc::downgrade(inner);
    if let Ok(runtime) = crate::runtime() {
        runtime.spawn(async move {
            tokio::time::sleep(NETWORK_FOLLOWUP_PROBE_DELAY).await;
            let Some(inner) = weak.upgrade() else {
                return;
            };
            let current = {
                let state = inner.state.lock();
                state.connection == HostConnectionState::Connected
                    && state.generation == generation
                    && !state.explicit_disconnect
            };
            let latest = inner.monitoring.lock().followup_generation == seq;
            if current && latest {
                trigger_active_probe(inner, ProbeTrigger::NetworkFollowUp);
            }
        });
    }
}

// Called by the Android service, independently of a React instance. This changes
// scheduling only: stopping the service never removes or disconnects a runtime.
#[unsafe(no_mangle)]
pub extern "C" fn whip_set_background_monitoring_active(active: bool) {
    let registered = runtimes().read();
    if BACKGROUND_MONITORING_ACTIVE.swap(active, Ordering::AcqRel) == active {
        return;
    }
    log_lifecycle(format_args!(
        "background health monitoring enabled={active}"
    ));
    for inner in registered.values() {
        inner.monitoring.lock().background_monitoring_active = active;
        inner.monitoring_changed.notify_one();
        if active {
            inner.reconnect_wakeup.notify_one();
        }
    }
}

pub(super) fn set_monitoring_state(
    inner: &Arc<RuntimeInner>,
    app_active: bool,
    hosts_visible: bool,
) {
    let (start_worker, became_active) = {
        let mut monitoring = inner.monitoring.lock();
        monitoring.background_monitoring_active =
            BACKGROUND_MONITORING_ACTIVE.load(Ordering::Acquire);
        let became_active = app_active && !monitoring.app_active;
        monitoring.app_active = app_active;
        monitoring.hosts_visible = hosts_visible;
        let start_worker = if monitoring.worker_running {
            false
        } else {
            monitoring.worker_running = true;
            true
        };
        drop(monitoring);
        (start_worker, became_active)
    };
    inner.monitoring_changed.notify_one();
    super::core_attention::schedule(inner);
    if became_active {
        inner.reconnect_wakeup.notify_one();
        if inner.state.lock().connection == HostConnectionState::Connected {
            trigger_active_probe(inner.clone(), ProbeTrigger::Foreground);
        }
    }
    if !start_worker {
        return;
    }
    let weak = Arc::downgrade(inner);
    let changed = inner.monitoring_changed.clone();
    if let Ok(runtime) = crate::runtime() {
        runtime.spawn(async move {
            let now = Instant::now();
            let mut last_health = now.checked_sub(HEALTH_INTERVAL).unwrap_or(now);
            let mut last_reconcile = now.checked_sub(RECONCILE_INTERVAL).unwrap_or(now);
            let mut last_visible_latency = now.checked_sub(VISIBLE_LATENCY_INTERVAL).unwrap_or(now);
            loop {
                let Some(inner) = weak.upgrade() else {
                    return;
                };
                if inner.state.lock().explicit_disconnect {
                    return;
                }
                let active = inner.monitoring.lock().health_enabled();
                drop(inner);
                if !active {
                    changed.notified().await;
                    continue;
                }
                tokio::select! {
                    () = tokio::time::sleep(MONITOR_TICK) => {}
                    () = changed.notified() => {}
                }
                let Some(inner) = weak.upgrade() else {
                    return;
                };
                if inner.state.lock().explicit_disconnect {
                    return;
                }
                let (active, visible) = {
                    let monitoring = inner.monitoring.lock();
                    (
                        monitoring.health_enabled(),
                        monitoring.visible_latency_enabled(),
                    )
                };
                if !active {
                    continue;
                }
                let health_due = last_health.elapsed() >= HEALTH_INTERVAL;
                let visible_latency_due =
                    visible && last_visible_latency.elapsed() >= VISIBLE_LATENCY_INTERVAL;
                if visible_latency_due || health_due {
                    if visible_latency_due {
                        last_visible_latency = Instant::now();
                    }
                    if health_due {
                        last_health = Instant::now();
                        tokio::spawn(measure_application_latency_inner(inner.clone()));
                    }
                    probe(inner.clone()).await;
                    if inner.config.herdr_enabled && inner.herdr.check_downstreams().await {
                        super::core_projection::schedule(&inner, true);
                    }
                }
                let reconcile_due = last_reconcile.elapsed() >= RECONCILE_INTERVAL;
                let needs_reconcile = {
                    let state = inner.state.lock();
                    inner.config.herdr_enabled
                        && state.connection == HostConnectionState::Connected
                        && (reconcile_due
                            || (health_due
                                && (state.host_state.projection().needs_resync
                                    || state.host_state.projection().freshness
                                        != crate::host_state::HostFreshness::Fresh)))
                };
                if needs_reconcile {
                    if reconcile_due {
                        last_reconcile = Instant::now();
                    }
                    let _ = refresh_host_state_inner(inner).await;
                }
            }
        });
    } else {
        inner.monitoring.lock().worker_running = false;
    }
}

async fn probe(inner: Arc<RuntimeInner>) {
    let generation = {
        let state = inner.state.lock();
        if state.connection != HostConnectionState::Connected {
            return;
        }
        state.generation
    };
    let result = measure_host_latency_inner(inner.clone()).await;
    {
        let state = inner.state.lock();
        if state.generation != generation || state.connection != HostConnectionState::Connected {
            return;
        }
    }
    match result {
        Ok(measurement) => {
            inner.monitoring.lock().latency_failures = 0;
            emit(HostRuntimeEvent::LatencyMeasured {
                runtime_id: inner.id.clone(),
                measurement,
            });
        }
        Err(error) => {
            let failures = {
                let mut monitoring = inner.monitoring.lock();
                monitoring.latency_failures = monitoring.latency_failures.saturating_add(1);
                monitoring.latency_failures
            };
            if failures >= RECOVERY_FAILURE_THRESHOLD {
                inner.monitoring.lock().latency_failures = 0;
                begin_reconnect(
                    inner,
                    format!("host health check failed {failures} times: {error}"),
                    true,
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monitoring_defaults_to_background_without_polling() {
        let state = MonitoringState::default();
        assert!(!state.app_active);
        assert!(!state.hosts_visible);
        assert_eq!(state.latency_failures, 0);
    }

    #[test]
    fn health_and_visible_latency_have_independent_policies() {
        for app_active in [false, true] {
            for background_monitoring_active in [false, true] {
                for hosts_visible in [false, true] {
                    let state = MonitoringState {
                        app_active,
                        background_monitoring_active,
                        hosts_visible,
                        ..MonitoringState::default()
                    };
                    assert_eq!(
                        state.health_enabled(),
                        app_active || background_monitoring_active
                    );
                    assert_eq!(state.visible_latency_enabled(), app_active && hosts_visible);
                }
            }
        }
    }
}
