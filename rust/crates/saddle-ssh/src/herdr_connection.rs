//! Generation-aware transport boundary for Herdr Core (`hc`) streams.

use std::future::Future;
use std::sync::{
    Arc, Weak,
    atomic::{AtomicBool, AtomicU64, Ordering},
};

use parking_lot::RwLock;
use tokio::sync::{Mutex, watch};

use crate::herdr_api::HerdrControlError;
#[cfg(test)]
use crate::ssh::SshErrorCode;
use crate::ssh::{CommandOutput, SshFailure, SshSession};

pub(crate) const HERDR_DISABLED_MESSAGE: &str = "Herdr is disabled for this host";
static NEXT_STREAM_ID: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, thiserror::Error)]
pub(crate) enum HerdrConnectionError {
    #[error("Herdr connection is disconnected")]
    Disconnected,
    #[error("Herdr connection was replaced while the operation was active")]
    Stale,
    #[error(transparent)]
    Transport(#[from] SshFailure),
}

#[cfg(test)]
impl HerdrConnectionError {
    pub(crate) fn is_timeout(&self) -> bool {
        matches!(
            self,
            Self::Transport(SshFailure::Transport {
                code: SshErrorCode::ConnectionTimeout,
                ..
            })
        )
    }
}

struct ConnectionState {
    revision: u64,
    generation: u64,
    ssh: Option<Arc<SshSession>>,
}

#[derive(Clone)]
struct ConnectionSnapshot {
    revision: u64,
    generation: u64,
    ssh: Arc<SshSession>,
}

/// The stable connection object used by every Herdr Core protocol consumer.
///
/// HostRuntime replaces the SSH session inside this object. Callers retain the
/// same `Arc<HerdrConnection>` and ask it for the multiplexed core client or
/// raw exec/socket streams; they never need to coordinate SSH generations or
/// stale callbacks.
pub(crate) struct HerdrConnection {
    client_key: String,
    enabled: bool,
    session_name: String,
    state: RwLock<ConnectionState>,
    lifecycle: watch::Sender<u64>,
    core_command: RwLock<String>,
    explicit_socket: Option<String>,
    core: RwLock<Option<Arc<crate::hc_transport::Core>>>,
    core_start: Mutex<()>,
}

impl HerdrConnection {
    pub(crate) fn new(
        client_key: String,
        session_name: String,
        socket_path: Option<String>,
        enabled: bool,
    ) -> Arc<Self> {
        let (lifecycle, _) = watch::channel(0);
        Arc::new(Self {
            client_key,
            enabled,
            session_name,
            state: RwLock::new(ConnectionState {
                revision: 0,
                generation: 0,
                ssh: None,
            }),
            lifecycle,
            core_command: RwLock::new("hc".into()),
            explicit_socket: socket_path,
            core: RwLock::new(None),
            core_start: Mutex::new(()),
        })
    }

    pub(crate) fn client_key(&self) -> &str {
        &self.client_key
    }

    pub(crate) fn configure_command(&self, command: String) {
        *self.core_command.write() = command;
    }

    pub(crate) fn core_command(&self) -> String {
        let command = self.core_command.read();
        if command.trim().is_empty() || command.trim() == "herdr" {
            "hc".into()
        } else {
            command.clone()
        }
    }

    pub(crate) fn routes(&self) -> Option<herdr_protocol::hc::client::CoreRoutes> {
        let core = self.core.read().clone()?;
        core.routes()
    }

    pub(crate) async fn check_downstreams(&self) -> bool {
        let Some(core) = self.core.read().clone() else {
            return false;
        };
        core.check_downstreams().await
    }

    pub(crate) async fn core(
        self: &Arc<Self>,
    ) -> Result<Arc<crate::hc_transport::Core>, HerdrControlError> {
        if !self.enabled {
            return Err(HerdrControlError::InvalidField(
                HERDR_DISABLED_MESSAGE.into(),
            ));
        }
        let _start = self.core_start.lock().await;
        if let Some(core) = self.core.read().as_ref().filter(|core| core.is_alive()) {
            return Ok(core.clone());
        }
        let core = crate::hc_transport::Core::open(
            self.clone(),
            &self.core_command(),
            &self.session_name,
            self.explicit_socket.as_deref(),
        )
        .await?;
        if !core.is_alive() {
            return Err(HerdrControlError::TransportDisconnected(
                "core changed while connecting".into(),
            ));
        }
        *self.core.write() = Some(core.clone());
        Ok(core)
    }

    pub(crate) fn install(&self, generation: u64, ssh: Arc<SshSession>) -> Option<Arc<SshSession>> {
        let (revision, previous) = {
            let mut state = self.state.write();
            state.revision = state.revision.wrapping_add(1);
            state.generation = generation;
            let previous = state.ssh.replace(ssh);
            (state.revision, previous)
        };
        self.lifecycle.send_replace(revision);
        let old_core = self.core.write().take();
        if let Some(core) = old_core {
            core.fail(HerdrControlError::TransportDisconnected(
                "SSH session replaced".into(),
            ));
        }
        previous
    }

    pub(crate) fn clear(&self, generation: u64) -> Option<Arc<SshSession>> {
        let (revision, previous) = {
            let mut state = self.state.write();
            if state.generation != generation || state.ssh.is_none() {
                return None;
            }
            state.revision = state.revision.wrapping_add(1);
            let previous = state.ssh.take();
            (state.revision, previous)
        };
        self.lifecycle.send_replace(revision);
        let old_core = self.core.write().take();
        if let Some(core) = old_core {
            core.fail(HerdrControlError::TransportDisconnected(
                "SSH session disconnected".into(),
            ));
        }
        previous
    }

    pub(crate) fn current_ssh(&self) -> Result<Arc<SshSession>, HerdrConnectionError> {
        Ok(self.snapshot()?.ssh)
    }

    /// Returns the currently installed SSH session handle even if its transport
    /// has already dropped, or `None` when no transport is installed.
    pub(crate) fn installed_ssh(&self) -> Option<Arc<SshSession>> {
        self.state.read().ssh.clone()
    }

    pub(crate) fn resolved_socket_path(&self) -> Option<String> {
        if !self.enabled {
            return None;
        }
        self.core
            .read()
            .as_ref()
            .and_then(|core| core.socket_path())
            .or_else(|| self.explicit_socket.clone())
    }

    pub(crate) async fn execute(
        &self,
        command: &str,
    ) -> Result<CommandOutput, HerdrConnectionError> {
        let snapshot = self.snapshot()?;
        self.wait_current(&snapshot, snapshot.ssh.execute(command))
            .await?
            .map_err(Into::into)
    }

    fn snapshot(&self) -> Result<ConnectionSnapshot, HerdrConnectionError> {
        let state = self.state.read();
        let ssh = state
            .ssh
            .clone()
            .filter(|ssh| ssh.is_alive())
            .ok_or(HerdrConnectionError::Disconnected)?;
        Ok(ConnectionSnapshot {
            revision: state.revision,
            generation: state.generation,
            ssh,
        })
    }

    fn snapshot_is_current(&self, snapshot: &ConnectionSnapshot) -> bool {
        let state = self.state.read();
        state.revision == snapshot.revision
            && state.generation == snapshot.generation
            && state
                .ssh
                .as_ref()
                .is_some_and(|ssh| Arc::ptr_eq(ssh, &snapshot.ssh) && ssh.is_alive())
    }

    async fn wait_current<T, F>(
        &self,
        snapshot: &ConnectionSnapshot,
        future: F,
    ) -> Result<T, HerdrConnectionError>
    where
        F: Future<Output = T>,
    {
        let mut lifecycle = self.lifecycle.subscribe();
        if *lifecycle.borrow_and_update() != snapshot.revision
            || !self.snapshot_is_current(snapshot)
        {
            return Err(HerdrConnectionError::Stale);
        }
        tokio::select! {
            result = future => {
                if self.snapshot_is_current(snapshot) {
                    Ok(result)
                } else {
                    Err(HerdrConnectionError::Stale)
                }
            }
            changed = lifecycle.changed() => {
                let _ = changed;
                Err(HerdrConnectionError::Stale)
            }
        }
    }

    pub(crate) async fn open_exec_stream(
        self: &Arc<Self>,
        label: &str,
        command: &str,
        data: Arc<dyn Fn(Vec<u8>) + Send + Sync>,
        closed: Arc<dyn Fn(String) + Send + Sync>,
    ) -> Result<Arc<ConnectionExecStream>, HerdrConnectionError> {
        let snapshot = self.snapshot()?;
        let stream_id = NEXT_STREAM_ID.fetch_add(1, Ordering::Relaxed);
        let channel_id = format!("whip-{}-{stream_id}", channel_label(label));
        let weak_connection = Arc::downgrade(self);
        let callback_revision = snapshot.revision;
        let guarded_data = Arc::new(move |bytes| {
            if connection_revision_is_current(&weak_connection, callback_revision) {
                data(bytes);
            }
        });
        let weak_connection = Arc::downgrade(self);
        let guarded_closed = Arc::new(move |reason| {
            if connection_revision_is_current(&weak_connection, callback_revision) {
                closed(reason);
            }
        });
        let opened = self
            .wait_current(
                &snapshot,
                snapshot
                    .ssh
                    .open_exec(&channel_id, command, guarded_data, guarded_closed),
            )
            .await;
        match opened {
            Ok(Ok(())) => Ok(Arc::new(ConnectionExecStream {
                connection: self.clone(),
                snapshot,
                channel_id,
                closed: AtomicBool::new(false),
            })),
            Ok(Err(error)) => Err(error.into()),
            Err(error) => {
                let _ = snapshot.ssh.close_exec(&channel_id);
                Err(error)
            }
        }
    }

    /// Open a discovered Herdr Core Unix socket directly over SSH streamlocal.
    pub(crate) async fn open_raw_socket(
        self: &Arc<Self>,
        path: &str,
        data: Arc<dyn Fn(Vec<u8>) + Send + Sync>,
        closed: Arc<dyn Fn(String) + Send + Sync>,
    ) -> Result<Arc<HerdrStream>, HerdrConnectionError> {
        let snapshot = self.snapshot()?;
        let channel_id = format!(
            "whip-core-{}",
            NEXT_STREAM_ID.fetch_add(1, Ordering::Relaxed)
        );
        let weak = Arc::downgrade(self);
        let revision = snapshot.revision;
        let data = Arc::new(move |bytes| {
            if connection_revision_is_current(&weak, revision) {
                data(bytes);
            }
        });
        let weak = Arc::downgrade(self);
        let closed = Arc::new(move |reason| {
            if connection_revision_is_current(&weak, revision) {
                closed(reason);
            }
        });
        let opened = self
            .wait_current(
                &snapshot,
                snapshot
                    .ssh
                    .open_unix_socket(&channel_id, path, 32 * 1024, data, closed),
            )
            .await;
        match opened {
            Ok(Ok(())) => Ok(Arc::new(HerdrStream {
                connection: self.clone(),
                snapshot,
                channel_id,
                closed: AtomicBool::new(false),
            })),
            Ok(Err(error)) => Err(error.into()),
            Err(error) => {
                let _ = snapshot.ssh.close_unix_socket(&channel_id);
                Err(error)
            }
        }
    }

    pub(crate) fn revision(&self) -> u64 {
        self.state.read().revision
    }
}

fn connection_revision_is_current(connection: &Weak<HerdrConnection>, revision: u64) -> bool {
    connection
        .upgrade()
        .is_some_and(|connection| connection.state.read().revision == revision)
}

fn channel_label(label: &str) -> String {
    let label = label
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || character == '-' {
                character
            } else {
                '-'
            }
        })
        .collect::<String>();
    if label.is_empty() {
        "stream".to_owned()
    } else {
        label
    }
}

pub(crate) struct HerdrStream {
    connection: Arc<HerdrConnection>,
    snapshot: ConnectionSnapshot,
    channel_id: String,
    closed: AtomicBool,
}

impl HerdrStream {
    pub(crate) fn write(&self, bytes: Vec<u8>) -> Result<(), HerdrConnectionError> {
        if !self.connection.snapshot_is_current(&self.snapshot) {
            return Err(HerdrConnectionError::Stale);
        }
        self.snapshot
            .ssh
            .write_unix_socket(&self.channel_id, bytes, false)
            .map_err(Into::into)
    }

    pub(crate) async fn wait_current<T, F>(&self, future: F) -> Result<T, HerdrConnectionError>
    where
        F: Future<Output = T>,
    {
        self.connection.wait_current(&self.snapshot, future).await
    }

    pub(crate) fn close(&self) -> Result<(), HerdrConnectionError> {
        if self.closed.swap(true, Ordering::AcqRel) {
            return Ok(());
        }
        self.snapshot
            .ssh
            .close_unix_socket(&self.channel_id)
            .map_err(Into::into)
    }
}

impl Drop for HerdrStream {
    fn drop(&mut self) {
        let _ = self.close();
    }
}

pub(crate) struct ConnectionExecStream {
    connection: Arc<HerdrConnection>,
    snapshot: ConnectionSnapshot,
    channel_id: String,
    closed: AtomicBool,
}

impl std::fmt::Debug for ConnectionExecStream {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("ConnectionExecStream")
            .field("channel_id", &self.channel_id)
            .field("current", &self.is_current())
            .finish_non_exhaustive()
    }
}

impl ConnectionExecStream {
    pub(crate) fn write(&self, bytes: Vec<u8>) -> Result<(), HerdrConnectionError> {
        if !self.is_current() {
            return Err(HerdrConnectionError::Stale);
        }
        self.snapshot
            .ssh
            .write_exec(&self.channel_id, bytes)
            .map_err(Into::into)
    }

    pub(crate) async fn wait_current<T, F: Future<Output = T>>(
        &self,
        future: F,
    ) -> Result<T, HerdrConnectionError> {
        self.connection.wait_current(&self.snapshot, future).await
    }

    pub(crate) fn close(&self) -> Result<(), HerdrConnectionError> {
        if self.closed.swap(true, Ordering::AcqRel) {
            return Ok(());
        }
        self.snapshot
            .ssh
            .close_exec(&self.channel_id)
            .map_err(Into::into)
    }

    pub(crate) fn is_current(&self) -> bool {
        self.connection.snapshot_is_current(&self.snapshot)
    }
}

impl Drop for ConnectionExecStream {
    fn drop(&mut self) {
        let _ = self.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn callback_revision_guard_rejects_replaced_connections() {
        let connection = HerdrConnection::new("test".to_owned(), String::new(), None, true);
        let revision = connection.state.read().revision;
        assert!(connection_revision_is_current(
            &Arc::downgrade(&connection),
            revision
        ));
        connection.state.write().revision = revision.wrapping_add(1);
        assert!(!connection_revision_is_current(
            &Arc::downgrade(&connection),
            revision
        ));
    }

    #[test]
    fn channel_labels_cannot_escape_the_connection_namespace() {
        assert_eq!(channel_label("git review/diff"), "git-review-diff");
        assert_eq!(channel_label(""), "stream");
    }

    #[test]
    fn timeout_classification_uses_the_typed_ssh_code() {
        let timeout = HerdrConnectionError::Transport(SshFailure::Transport {
            code: SshErrorCode::ConnectionTimeout,
            message: "localized timeout diagnostic".to_owned(),
        });
        let other = HerdrConnectionError::Transport(SshFailure::Transport {
            code: SshErrorCode::SessionClosed,
            message: "timed out text in a non-timeout error".to_owned(),
        });
        assert!(timeout.is_timeout());
        assert!(!other.is_timeout());
    }
}
