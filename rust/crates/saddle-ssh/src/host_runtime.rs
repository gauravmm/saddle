//! Rust-owned lifecycle for one connected Whip/Herdr host.

mod actions;
mod agent_controls;
pub use agent_controls::AgentControlView;
mod agent_identity;
mod agents;
mod connection;
mod core_attention;
mod core_projection;
pub(crate) mod diagnostics;
mod directory_cache;
mod download_execution;

mod events;
mod git_discovery;
mod github;
mod herdr_setup;
mod host_latency;
mod shell_directory;
mod terminal_admission;
pub use herdr_setup::{HerdrInstallOutcome, HerdrInstallationStatus, HerdrSetup};
pub use terminal_admission::TerminalInputPermit;
mod monitoring;
mod remote_files;
mod remote_text;
pub use remote_text::{RemoteTextAnchor, RemoteTextPage, RemoteTextReader, RemoteTextRow};
mod selection;
pub use selection::TerminalSelectionSnapshot;
mod submissions;
mod terminal;
pub(crate) use submissions::submission_transport;

use std::collections::{HashMap, HashSet};
use std::sync::{
    Arc, OnceLock,
    atomic::{AtomicU64, Ordering},
};
use std::time::{Duration, Instant};

use parking_lot::{Mutex, RwLock};
use tokio::sync::{Mutex as AsyncMutex, Notify, watch};

use crate::herdr_connection::HerdrConnection;
use crate::herdr_terminal::HerdrBridgeId;
use crate::host_state::{AgentStatusTransition, HostOfflineCache, HostState, HostStateSnapshot};
use crate::remote_ops::{PreviewState, RemoteOperationManager, TransferProgress};
use crate::ssh::{SshErrorCode, SshFailure, SshSession};
#[cfg(test)]
use agents::*;
use connection::{
    begin_reconnect, begin_reconnect_for_generation, connect_chain_until_cancelled,
    control_request_inner, current_generation, current_ssh, ensure_herdr_server,
    is_transport_control_error, reconnect_delay, runtime_jitter, validate_config,
    validate_generation,
};
pub(crate) use connection::{disconnect_sessions, ssh_config, validate_tunnel_route};
use diagnostics::{
    emit_diagnostic, emit_diagnostic_started, emit_slow_or_failed_diagnostic, log_lifecycle,
    measure_latency_on,
};
use events::{
    begin_host_state_sync, reconcile_control_result, reconcile_host_state_subscription,
    refresh_host_state_inner, schedule_event_retry, start_desired_events,
};
pub(crate) use events::{
    core_state_changed, event_subscription_closed, terminal_bridge_closed,
    terminal_bridge_received_output,
};
use host_latency::{
    clear_latency_transport, clear_latency_transport_for_generation,
    measure_application_latency_inner, measure_host_latency_inner,
};
use monitoring::MonitoringState;
use remote_files::{invalidate_remote_operations, resolved_remote_path};
use terminal::{
    NEXT_TERMINAL_OPERATION_EPOCH, PLAIN_SSH_ENDED_MESSAGE, close_terminal_intent,
    maybe_restore_terminals, schedule_terminal_retry,
};

const MAX_RECONNECT_ATTEMPTS: u32 = 5;
const INITIAL_RECONNECT_DELAY_MS: u64 = 750;
const MAX_RECONNECT_DELAY_MS: u64 = 8_000;
const INITIAL_PERSISTENT_RECONNECT_DELAY_MS: u64 = 15_000;
const MAX_PERSISTENT_RECONNECT_DELAY_MS: u64 = 60_000;
const HERDR_READINESS_TIMEOUT: Duration = Duration::from_secs(12);
const HERDR_READINESS_ATTEMPT_TIMEOUT: Duration = Duration::from_secs(2);
const SLOW_RUNTIME_DIAGNOSTIC_MS: f64 = 200.0;
const MIN_TERMINAL_COLUMNS: u32 = 20;
const MIN_TERMINAL_ROWS: u32 = 8;
static NEXT_RUNTIME_ID: AtomicU64 = AtomicU64::new(1);
static NEXT_RUNTIME_INCARNATION: AtomicU64 = AtomicU64::new(1);
// Process ownership is independent of foreign wrappers and Android services.
static RUNTIMES: OnceLock<RwLock<HashMap<String, Arc<RuntimeInner>>>> = OnceLock::new();
static EVENT_SINK: OnceLock<RwLock<Option<Arc<dyn HostRuntimeEventSink>>>> = OnceLock::new();

fn runtimes() -> &'static RwLock<HashMap<String, Arc<RuntimeInner>>> {
    RUNTIMES.get_or_init(|| RwLock::new(HashMap::new()))
}

fn unregister_runtime(inner: &Arc<RuntimeInner>) {
    let mut registered = runtimes().write();
    let owns_registration = registered
        .get(&inner.id)
        .is_some_and(|runtime| Arc::ptr_eq(runtime, inner));
    if owns_registration {
        registered.remove(&inner.id);
    }
}

fn event_sink() -> &'static RwLock<Option<Arc<dyn HostRuntimeEventSink>>> {
    EVENT_SINK.get_or_init(|| RwLock::new(None))
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum HostSshCredential {
    Password {
        password: String,
    },
    Key {
        private_key: String,
        passphrase: Option<String>,
    },
    None,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct HostSshConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub credential: HostSshCredential,
    pub forward_agent: bool,
    pub cloudflare_tunnel: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct HostRuntimeConfig {
    pub runtime_id: String,
    pub ssh: HostSshConfig,
    pub jump_hosts: Vec<HostSshConfig>,
    pub herdr_enabled: bool,
    pub session_name: String,
    pub herdr_command: String,
    pub socket_path: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum HostConnectionState {
    Disconnected,
    Connecting,
    Connected,
    Reconnecting,
    Disconnecting,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum HostTerminalState {
    Opening,
    Attached,
    Restoring,
    Closed,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum HostTerminalResizeOutcome {
    Deferred,
    Deduplicated,
    Dispatched,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Record)]
pub struct HostTerminalGeometry {
    pub columns: u32,
    pub rows: u32,
    pub cell_width_px: u32,
    pub cell_height_px: u32,
}

#[derive(Clone, Debug, uniffi::Record)]
pub struct HostTerminalColors {
    pub bg: String,
    pub fg: String,
    pub cursor: String,
}

impl HostTerminalGeometry {
    fn normalized(columns: u32, rows: u32, cell_width_px: u32, cell_height_px: u32) -> Self {
        Self {
            columns: columns.max(MIN_TERMINAL_COLUMNS),
            rows: rows.max(MIN_TERMINAL_ROWS),
            cell_width_px,
            cell_height_px,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct HostRuntimeStatus {
    pub state: HostConnectionState,
    pub generation: u64,
    pub reconnect_attempt: u32,
    pub error: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum RuntimeDiagnosticOperation {
    SshConnect,
    SshReconnect,
    SshReconnectFast,
    SshReconnectPersistent,
    HostLatencyProbe,
    ApplicationLatencyProbe,
    HerdrRequest,
    HerdrRecovery,
    TerminalAttach,
    TerminalRecovery,
    SshShellRecovery,
    EventStreamRecovery,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum RuntimeDiagnosticOutcome {
    Succeeded,
    Failed,
    Started,
}

#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct RuntimeDiagnostic {
    pub operation: RuntimeDiagnosticOperation,
    pub duration_ms: f64,
    pub transport_duration_ms: Option<f64>,
    pub outcome: RuntimeDiagnosticOutcome,
    pub terminal_id: Option<String>,
    pub error: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, uniffi::Record)]
pub struct HostLatencyMeasurement {
    pub ssh_rtt_ms: f64,
    pub total_ms: f64,
    pub runtime_overhead_ms: f64,
}

#[derive(Clone, Debug, PartialEq, uniffi::Enum)]
// UniFFI data enums cannot box an associated record. Herdr events remain typed
// instead of crossing the native boundary as serialized JSON.
#[allow(
    clippy::large_enum_variant,
    reason = "UniFFI data enums cannot box associated records without changing the native API"
)]
pub enum HostRuntimeEvent {
    ConnectionStateChanged {
        runtime_id: String,
        status: HostRuntimeStatus,
    },
    ReconnectScheduled {
        runtime_id: String,
        attempt: u32,
        delay_ms: u64,
        reason: String,
    },
    Reconnected {
        runtime_id: String,
        generation: u64,
        restored_terminals: u32,
    },
    TerminalStateChanged {
        runtime_id: String,
        terminal_id: String,
        state: HostTerminalState,
        reconnect_attempt: u32,
        retrying: bool,
        error: Option<String>,
    },
    SshShellDirectoryChanged {
        runtime_id: String,
        terminal_id: String,
    },
    SshShellData {
        runtime_id: String,
        terminal_id: String,
        bytes: Vec<u8>,
    },
    SshShellClosed {
        runtime_id: String,
        terminal_id: String,
        reason: String,
    },
    HostStateChanged {
        runtime_id: String,
        state: HostStateSnapshot,
        agent_status_transitions: Vec<AgentStatusTransition>,
    },
    LatencyMeasured {
        runtime_id: String,
        measurement: HostLatencyMeasurement,
    },
    EventSubscriptionClosed {
        runtime_id: String,
        reason: String,
    },
    EventSubscriptionRestored {
        runtime_id: String,
        generation: u64,
    },
    TransferProgressChanged {
        runtime_id: String,
        progress: TransferProgress,
    },
    PreviewStateChanged {
        runtime_id: String,
        preview_id: String,
        state: PreviewState,
        error: Option<String>,
    },
    Diagnostic {
        runtime_id: String,
        diagnostic: RuntimeDiagnostic,
    },
    FatalError {
        runtime_id: String,
        message: String,
    },
    TerminalExited {
        runtime_id: String,
        terminal_id: String,
        generation: u64,
    },
}

#[uniffi::export(with_foreign)]
pub trait HostRuntimeEventSink: Send + Sync {
    fn event(&self, event: HostRuntimeEvent);
}

#[derive(Clone, Debug, thiserror::Error, uniffi::Error, PartialEq, Eq)]
pub enum HostRuntimeError {
    #[error("{0}")]
    AuthenticationFailure(String),
    #[error("unknown SSH host key")]
    HostKeyUnknown(crate::ssh::HostKeyChallenge),
    #[error("SSH host key changed")]
    HostKeyChanged(crate::ssh::HostKeyChallenge),
    #[error("SSH host certificates are not supported")]
    UnsupportedHostCertificate,
    #[error("{0}")]
    SshTransportFailure(String),
    #[error("{message}")]
    SshConnectionFailure { code: SshErrorCode, message: String },
    #[error("{0}")]
    HerdrUnavailable(String),
    #[error("Herdr did not become ready within {timeout_ms} ms: {last_error}")]
    HerdrReadinessTimeout { timeout_ms: u64, last_error: String },
    #[error("{0}")]
    ControlConnectionFailure(String),
    #[error("{0}")]
    ReconnectExhausted(String),
    #[error("{0}")]
    RuntimeDisconnected(String),
    #[error("{0}")]
    TerminalUnavailable(String),
    #[error("{0}")]
    StaleOperation(String),
    #[error("{0}")]
    InvalidConfiguration(String),
    #[error("{0}")]
    RemoteFileFailure(String),
    #[error("{0}")]
    TransferFailure(String),
    #[error("{0}")]
    TransferCancelled(String),
    #[error("{0}")]
    GitFailure(String),
    #[error("{0}")]
    PreviewFailure(String),
    #[error("pane submission failed after {submitted_parts} completed paste parts: {message}")]
    PaneSubmissionFailure {
        submitted_parts: u32,
        message: String,
    },
}

impl From<SshFailure> for HostRuntimeError {
    fn from(error: SshFailure) -> Self {
        match error {
            SshFailure::Authentication(message) => Self::AuthenticationFailure(message),
            SshFailure::HostKeyUnknown(challenge) => Self::HostKeyUnknown(*challenge),
            SshFailure::HostKeyChanged(challenge) => Self::HostKeyChanged(*challenge),
            SshFailure::UnsupportedHostCertificate => Self::UnsupportedHostCertificate,
            SshFailure::Transport { code, message } => Self::SshConnectionFailure { code, message },
        }
    }
}

#[derive(Clone, Debug)]
struct TerminalRuntime {
    state: HostTerminalState,
    columns: u32,
    rows: u32,
    cell_width_px: u32,
    cell_height_px: u32,
    operation_epoch: u64,
    reconnect_attempt: u32,
    retry_running: bool,
    bridge_id: Option<HerdrBridgeId>,
}

#[derive(Clone, Debug)]
struct SshShellRuntime {
    directory: shell_directory::ShellDirectory,
    desired_open: bool,
    state: HostTerminalState,
    geometry: HostTerminalGeometry,
    dispatched_geometry: Option<HostTerminalGeometry>,
    operation_epoch: u64,
    reconnect_attempt: u32,
    retry_running: bool,
}

#[derive(Clone, Debug)]
struct EventSubscriptionRuntime {
    pane_ids: Vec<String>,
    operation_epoch: u64,
    retry_running: bool,
}

#[derive(Debug)]
struct BeginReconnectPlan {
    epoch: u64,
    generation: u64,
    herdr_terminals: Vec<String>,
    ended_ssh_shells: Vec<String>,
}

#[derive(Debug)]
struct RuntimeState {
    connection: HostConnectionState,
    generation: u64,
    epoch: u64,
    reconnect_attempt: u32,
    reconnect_running: bool,
    fast_restart_blocked: bool,
    restore_pending: Option<u64>,
    recovery_started_at: Option<Instant>,
    last_recovery_first_frame_ms: Option<f64>,
    herdr_recovery_revision: u64,
    herdr_recovery_error: Option<String>,
    explicit_disconnect: bool,
    route_trust_failed: bool,
    last_error: Option<String>,
    protocol: Option<u32>,
    event: Option<EventSubscriptionRuntime>,
    terminals: HashMap<String, TerminalRuntime>,
    terminal_admission: HashMap<String, terminal_admission::Arbitration>,
    terminal_dispatched_geometries: HashMap<String, HostTerminalGeometry>,
    terminal_kitty_keyboard_report_all: HashMap<String, bool>,
    ssh_shells: HashMap<String, SshShellRuntime>,
    ended_ssh_shells: HashSet<String>,
    host_state: HostState,
}

impl RuntimeState {
    fn new(_config: &HostRuntimeConfig) -> Self {
        Self {
            connection: HostConnectionState::Disconnected,
            generation: 0,
            epoch: 0,
            reconnect_attempt: 0,
            reconnect_running: false,
            fast_restart_blocked: false,
            restore_pending: None,
            recovery_started_at: None,
            last_recovery_first_frame_ms: None,
            herdr_recovery_revision: 0,
            herdr_recovery_error: None,
            explicit_disconnect: false,
            route_trust_failed: false,
            last_error: None,
            protocol: None,
            event: None,
            terminals: HashMap::new(),
            terminal_admission: HashMap::new(),
            terminal_dispatched_geometries: HashMap::new(),
            terminal_kitty_keyboard_report_all: HashMap::new(),
            ssh_shells: HashMap::new(),
            ended_ssh_shells: HashSet::new(),
            host_state: HostState::default(),
        }
    }

    fn status(&self) -> HostRuntimeStatus {
        HostRuntimeStatus {
            state: self.connection,
            generation: self.generation,
            reconnect_attempt: self.reconnect_attempt,
            error: self.last_error.clone(),
        }
    }

    fn begin_connect(&mut self) -> Result<u64, HostRuntimeError> {
        if self.explicit_disconnect {
            return Err(HostRuntimeError::RuntimeDisconnected(
                "host runtime was explicitly disconnected; acquire a new runtime".to_owned(),
            ));
        }
        match self.connection {
            HostConnectionState::Connecting | HostConnectionState::Reconnecting => {
                return Err(HostRuntimeError::StaleOperation(
                    "a host connection operation is already active".to_owned(),
                ));
            }
            HostConnectionState::Connected => return Ok(self.epoch),
            _ => {}
        }
        self.epoch = self.epoch.wrapping_add(1);
        self.connection = HostConnectionState::Connecting;
        self.explicit_disconnect = false;
        self.last_error = None;
        Ok(self.epoch)
    }

    fn install_connection(&mut self, epoch: u64) -> bool {
        if self.epoch != epoch || self.explicit_disconnect {
            return false;
        }
        self.generation = self.generation.wrapping_add(1);
        self.connection = HostConnectionState::Connected;
        self.route_trust_failed = false;
        self.fast_restart_blocked = false;
        self.reconnect_attempt = 0;
        self.reconnect_running = false;
        self.last_error = None;
        self.host_state.connection_installed(self.generation);
        true
    }

    fn begin_reconnect(
        &mut self,
        expected_generation: Option<u64>,
        reason: &str,
    ) -> Option<BeginReconnectPlan> {
        if self.explicit_disconnect || self.reconnect_running {
            return None;
        }
        if expected_generation.is_some_and(|generation| {
            self.connection != HostConnectionState::Connected || self.generation != generation
        }) {
            return None;
        }
        self.epoch = self.epoch.wrapping_add(1);
        self.connection = HostConnectionState::Reconnecting;
        self.reconnect_running = true;
        self.fast_restart_blocked = false;
        self.reconnect_attempt = 0;
        self.last_error = Some(reason.to_owned());
        self.recovery_started_at = Some(Instant::now());
        self.host_state.mark_reconnecting(reason.to_owned());
        self.terminal_dispatched_geometries.clear();
        let mut herdr_terminals = Vec::new();
        for (terminal_id, terminal) in &mut self.terminals {
            self.terminal_kitty_keyboard_report_all
                .insert(terminal_id.clone(), false);
            if terminal.state != HostTerminalState::Closed {
                terminal.operation_epoch =
                    NEXT_TERMINAL_OPERATION_EPOCH.fetch_add(1, Ordering::Relaxed);
                terminal.state = HostTerminalState::Restoring;
                terminal.reconnect_attempt = 0;
                // No restore worker owns this terminal yet; restore_pending
                // coordinates restoration once host state syncs live.
                terminal.retry_running = false;
                terminal.bridge_id = None;
                herdr_terminals.push(terminal_id.clone());
            }
        }
        self.restore_pending = (!herdr_terminals.is_empty()).then_some(self.epoch);
        let mut ended_ssh_shells = Vec::new();
        for (terminal_id, shell) in &mut self.ssh_shells {
            shell.directory = shell_directory::ShellDirectory::default();
            if shell.desired_open || shell.state != HostTerminalState::Closed {
                let newly_ended = self.ended_ssh_shells.insert(terminal_id.clone());
                shell.desired_open = false;
                shell.operation_epoch = shell.operation_epoch.wrapping_add(1);
                shell.state = HostTerminalState::Failed;
                shell.dispatched_geometry = None;
                shell.reconnect_attempt = 0;
                shell.retry_running = false;
                if newly_ended {
                    ended_ssh_shells.push(terminal_id.clone());
                }
            }
        }
        for admission in self.terminal_admission.values_mut() {
            admission.cancel_inputs();
        }
        Some(BeginReconnectPlan {
            epoch: self.epoch,
            generation: self.generation,
            herdr_terminals,
            ended_ssh_shells,
        })
    }

    fn disconnect(&mut self) -> u64 {
        self.terminal_admission.clear();
        self.epoch = self.epoch.wrapping_add(1);
        self.connection = HostConnectionState::Disconnecting;
        self.explicit_disconnect = true;
        self.reconnect_running = false;
        self.fast_restart_blocked = false;
        self.restore_pending = None;
        self.recovery_started_at = None;
        self.reconnect_attempt = 0;
        self.event = None;
        for terminal in self.terminals.values_mut() {
            terminal.operation_epoch = terminal.operation_epoch.wrapping_add(1);
            terminal.state = HostTerminalState::Closed;
            terminal.reconnect_attempt = 0;
            terminal.retry_running = false;
            terminal.bridge_id = None;
        }
        self.terminal_dispatched_geometries.clear();
        self.terminal_kitty_keyboard_report_all.clear();
        for shell in self.ssh_shells.values_mut() {
            shell.desired_open = false;
            shell.operation_epoch = shell.operation_epoch.wrapping_add(1);
            shell.state = HostTerminalState::Closed;
            shell.dispatched_geometry = None;
            shell.reconnect_attempt = 0;
            shell.retry_running = false;
        }
        self.ended_ssh_shells.clear();
        self.host_state.mark_disconnected();
        self.epoch
    }
}

struct RuntimeInner {
    route_gate: Mutex<Option<crate::app_core::TerminalRouteGate>>,
    id: String,
    incarnation: u64,
    config: zeroize::Zeroizing<HostRuntimeConfig>,
    state: Mutex<RuntimeState>,
    herdr: Arc<HerdrConnection>,
    jump_sessions: Mutex<Vec<Arc<SshSession>>>,
    operations: RemoteOperationManager,
    git_discovery: Mutex<git_discovery::GitDiscoveryCache>,
    git_discovery_operation: AsyncMutex<()>,
    directory_cache: Mutex<directory_cache::DirectoryCache>,
    agent_preferences: Mutex<agent_controls::AgentPreferences>,
    agent_control_operation: AsyncMutex<()>,
    latency_transport: AsyncMutex<Option<host_latency::LatencyTransport>>,
    herdr_startup: AsyncMutex<()>,
    herdr_installation: Mutex<Option<herdr_setup::Installation>>,
    herdr_recovery: AsyncMutex<()>,
    host_state_refresh: AsyncMutex<()>,
    shutdown: AsyncMutex<()>,
    cancellation: watch::Sender<u64>,
    network_restart: watch::Sender<u64>,
    status_tx: watch::Sender<HostRuntimeStatus>,
    terminal_settled: Notify,
    monitoring: Mutex<MonitoringState>,
    core_attention: Mutex<core_attention::State>,
    core_projection: Mutex<core_projection::State>,
    monitoring_changed: Arc<Notify>,
    reconnect_wakeup: Arc<Notify>,
}

impl Drop for RuntimeInner {
    fn drop(&mut self) {
        log_lifecycle(format_args!(
            "runtime destroyed: {} incarnation={}",
            self.id, self.incarnation
        ));
        self.monitoring_changed.notify_one();
        self.reconnect_wakeup.notify_one();
    }
}

#[derive(uniffi::Object)]
pub struct HostRuntime {
    inner: Arc<RuntimeInner>,
}

fn emit(event: HostRuntimeEvent) {
    // Foreign callbacks may synchronously re-enter HostRuntime. Never retain
    // either the sink registry lock or a runtime-state lock across the call.
    let sink = event_sink().read().clone();
    if let Some(sink) = sink {
        sink.event(event);
    }
}

fn publish_lifecycle_status(inner: &RuntimeInner) {
    let status = inner.state.lock().status();
    inner.status_tx.send_replace(status.clone());
    inner.terminal_settled.notify_waiters();
    emit(HostRuntimeEvent::ConnectionStateChanged {
        runtime_id: inner.id.clone(),
        status,
    });
}

fn emit_host_state(inner: &RuntimeInner) {
    let (state, agent_status_transitions) = {
        let mut runtime = inner.state.lock();
        let state = runtime.host_state.projection();
        let transitions = runtime.host_state.take_agent_status_transitions();
        drop(runtime);
        (state, transitions)
    };
    emit(HostRuntimeEvent::HostStateChanged {
        runtime_id: inner.id.clone(),
        state,
        agent_status_transitions,
    });
}

#[uniffi::export]
pub fn set_host_runtime_event_sink(sink: Arc<dyn HostRuntimeEventSink>) {
    *event_sink().write() = Some(sink);
}

#[uniffi::export]
pub fn clear_host_runtime_event_sink() {
    *event_sink().write() = None;
}

// React bridge invalidation detaches foreign callbacks, never SSH transports.
#[unsafe(no_mangle)]
pub extern "C" fn whip_detach_runtime_ui() {
    crate::app_database::detach_known_host_repository();
    crate::terminal_delivery::clear();
    clear_host_runtime_event_sink();
    crate::clear_herdr_terminal_event_sink();
    crate::ssh::clear_event_sink();
    let registered: Vec<_> = runtimes().read().values().cloned().collect();
    for inner in registered {
        monitoring::set_monitoring_state(&inner, false, false);
    }
    log_lifecycle(format_args!(
        "React bridge detached; process runtimes retained"
    ));
}

#[uniffi::export]
pub fn get_host_runtime(runtime_id: String) -> Option<Arc<HostRuntime>> {
    let inner = runtimes().read().get(&runtime_id).cloned()?;
    if inner.state.lock().explicit_disconnect {
        return None;
    }
    log_lifecycle(format_args!(
        "runtime adopted: {} incarnation={}",
        inner.id, inner.incarnation
    ));
    Some(Arc::new(HostRuntime { inner }))
}

pub(crate) fn runtime_identity_is_current(runtime_id: &str, incarnation: u64) -> bool {
    runtimes().read().get(runtime_id).is_some_and(|runtime| {
        runtime.incarnation == incarnation && !runtime.state.lock().explicit_disconnect
    })
}

#[uniffi::export]
pub fn create_host_runtime(
    config: HostRuntimeConfig,
) -> Result<Arc<HostRuntime>, HostRuntimeError> {
    let mut config = zeroize::Zeroizing::new(config);
    validate_config(&config)?;
    let HostRuntimeConfig {
        ssh, jump_hosts, ..
    } = &mut *config;
    for ssh in std::iter::once(ssh).chain(jump_hosts.iter_mut()) {
        ssh.retain_unlocked_key()?;
    }
    let id = if config.runtime_id.trim().is_empty() {
        format!(
            "host-runtime-{}",
            NEXT_RUNTIME_ID.fetch_add(1, Ordering::Relaxed)
        )
    } else {
        config.runtime_id.clone()
    };
    // Serialize lookup and insertion so simultaneous adopters cannot create two transports.
    let mut registered = runtimes().write();
    if let Some(inner) = registered.get(&id) {
        if inner.state.lock().explicit_disconnect {
            return Err(HostRuntimeError::RuntimeDisconnected(format!(
                "host runtime {id} is disconnecting"
            )));
        }
        log_lifecycle(format_args!(
            "runtime adopted: {id} incarnation={}",
            inner.incarnation
        ));
        return Ok(Arc::new(HostRuntime {
            inner: inner.clone(),
        }));
    }
    let state = RuntimeState::new(&config);
    let incarnation = NEXT_RUNTIME_INCARNATION.fetch_add(1, Ordering::Relaxed);
    let (cancellation, _) = watch::channel(0);
    let (network_restart, _) = watch::channel(0);
    let (status_tx, _) = watch::channel(state.status());
    let herdr = HerdrConnection::new(
        id.clone(),
        config.session_name.clone(),
        config.socket_path.clone(),
        config.herdr_enabled,
    );
    herdr.configure_command(config.herdr_command.clone());
    let inner = Arc::new(RuntimeInner {
        route_gate: Mutex::new(None),
        id: id.clone(),
        incarnation,
        state: Mutex::new(state),
        operations: RemoteOperationManager::default(),
        git_discovery: Mutex::new(git_discovery::GitDiscoveryCache::default()),
        git_discovery_operation: AsyncMutex::new(()),
        directory_cache: Mutex::new(directory_cache::DirectoryCache::default()),
        agent_preferences: Mutex::new(agent_controls::AgentPreferences::default()),
        agent_control_operation: AsyncMutex::new(()),
        latency_transport: AsyncMutex::new(None),
        herdr,
        jump_sessions: Mutex::new(Vec::new()),
        herdr_startup: AsyncMutex::new(()),
        herdr_installation: Mutex::new(None),
        herdr_recovery: AsyncMutex::new(()),
        host_state_refresh: AsyncMutex::new(()),
        shutdown: AsyncMutex::new(()),
        config,
        cancellation,
        network_restart,
        status_tx,
        terminal_settled: Notify::new(),
        monitoring: Mutex::new(MonitoringState::default()),
        core_attention: Mutex::new(core_attention::State::default()),
        core_projection: Mutex::new(core_projection::State::default()),
        monitoring_changed: Arc::new(Notify::new()),
        reconnect_wakeup: Arc::new(Notify::new()),
    });
    registered.insert(id.clone(), inner.clone());
    drop(registered);
    log_lifecycle(format_args!(
        "runtime created: {id} incarnation={incarnation}"
    ));
    monitoring::set_monitoring_state(&inner, false, false);
    Ok(Arc::new(HostRuntime { inner }))
}

#[uniffi::export]
impl HostRuntime {
    pub fn runtime_id(&self) -> String {
        self.inner.id.clone()
    }

    pub fn runtime_incarnation(&self) -> u64 {
        self.inner.incarnation
    }

    pub fn status(&self) -> HostRuntimeStatus {
        self.inner.status_tx.borrow().clone()
    }

    pub fn host_state(&self) -> HostStateSnapshot {
        self.inner.state.lock().host_state.projection()
    }

    pub fn set_monitoring_state(&self, app_active: bool, hosts_visible: bool) {
        monitoring::set_monitoring_state(&self.inner, app_active, hosts_visible);
    }
}

impl HostRuntime {
    pub(crate) fn app_session_state(&self) -> (HostRuntimeStatus, HostStateSnapshot, bool) {
        let state = self.inner.state.lock();
        (
            state.status(),
            state.host_state.projection(),
            state.host_state.is_connection_ready(),
        )
    }

    pub(crate) fn route_trust_failed(&self) -> bool {
        self.inner.state.lock().route_trust_failed
    }

    pub(crate) fn bind_route_gate(&self, gate: crate::app_core::TerminalRouteGate) {
        *self.inner.route_gate.lock() = Some(gate);
    }

    pub(crate) fn core_routes(&self) -> Option<herdr_protocol::hc::client::CoreRoutes> {
        self.inner.herdr.routes()
    }

    pub(crate) fn core_backend(&self) -> bool {
        self.inner.config.herdr_enabled
    }
}

// Snapshot serialization is internal to the Rust persistence worker.
impl HostRuntime {
    pub(crate) async fn export_offline_cache(
        &self,
        last_revision: Option<u64>,
    ) -> Result<Option<HostOfflineCache>, HostRuntimeError> {
        let inner = self.inner.clone();
        crate::runtime()
            .map_err(HostRuntimeError::SshTransportFailure)?
            .spawn_blocking(move || {
                inner
                    .state
                    .lock()
                    .host_state
                    .export_offline_cache(last_revision)
            })
            .await
            .map_err(|error| {
                HostRuntimeError::SshTransportFailure(format!(
                    "Offline cache export failed: {error}"
                ))
            })
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
pub(crate) fn terminal_delivery_test_guard() -> parking_lot::MutexGuard<'static, ()> {
    tests::EVENT_SINK_TEST_LOCK.lock()
}

pub(crate) fn workflow_host_connected(host: &crate::HostProfileRecord) -> bool {
    runtimes().read().values().any(|inner| {
        let ssh = &inner.config.ssh;
        let state = inner.state.lock();
        inner.id == host.id
            && ssh.host == host.host
            && ssh.cloudflare_tunnel == host.cloudflare_tunnel
            && host.port.parse::<u16>() == Ok(ssh.port)
            && ssh.username == host.username
            && matches!(
                (&ssh.credential, host.auth_mode),
                (HostSshCredential::Key { .. }, crate::HostAuthMode::Key)
                    | (HostSshCredential::None, crate::HostAuthMode::None)
                    | (
                        HostSshCredential::Password { .. },
                        crate::HostAuthMode::Password
                    )
            )
            && !state.explicit_disconnect
            && state.connection == HostConnectionState::Connected
    })
}
