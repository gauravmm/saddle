//! Whip's transport and native boundary for the shared control protocol.

use crate::herdr_connection::HerdrConnection;
use parking_lot::Mutex;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

pub(crate) use herdr_protocol::control::session_snapshot;
pub use herdr_protocol::control::{
    HerdrAgentInfo, HerdrAgentKind, HerdrAgentSessionInfo, HerdrAgentSessionKind, HerdrAgentStatus,
    HerdrControlRequest, HerdrControlResult, HerdrPaneInfo, HerdrPaneLayoutPane,
    HerdrPaneLayoutRect, HerdrPaneLayoutSnapshot, HerdrPaneLayoutSplit, HerdrPaneReadFormat,
    HerdrPaneReadResult, HerdrPaneReadSource, HerdrPaneScrollInfo, HerdrPaneZoomReason,
    HerdrPaneZoomResult, HerdrSessionSnapshot, HerdrSplitDirection, HerdrTabInfo,
    HerdrWorkspaceInfo, HerdrWorkspaceWorktreeInfo, HerdrWorktreeInfo,
};

macro_rules! native_type {
    ($kind:ident, $item:item) => {
        #[uniffi::remote($kind)]
        $item
    };
}
herdr_protocol::herdr_control_type_schema!(native_type);

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum HerdrTabLaunch {
    Shell,
    Agent {
        kind: HerdrAgentKind,
        args: Vec<String>,
    },
    Command {
        command: String,
    },
}

#[derive(Clone, Debug, PartialEq, uniffi::Enum)]
pub enum HerdrTabLaunchResult {
    Created {
        tab: HerdrTabInfo,
        root_pane: HerdrPaneInfo,
    },
    LaunchFailed {
        tab: HerdrTabInfo,
        root_pane: HerdrPaneInfo,
        stage: HerdrTabLaunchStage,
        failure: HerdrControlFailure,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum HerdrControlFailureKind {
    TransportDisconnected,
    MalformedResponse,
    ProtocolError,
    UnsupportedResponse,
    InvalidField,
    RequestCancelled,
    RequestTimeout,
}

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct HerdrControlFailure {
    pub kind: HerdrControlFailureKind,
    pub code: Option<String>,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum HerdrTabLaunchStage {
    AgentStart,
    CommandInput,
}

#[derive(Clone, Debug, thiserror::Error, uniffi::Error, PartialEq, Eq)]
pub enum HerdrControlError {
    #[error("{0}")]
    TransportDisconnected(String),
    #[error("{0}")]
    MalformedResponse(String),
    #[error("Herdr API error {0}: {1}")]
    ProtocolError(String, String),
    #[error("{0}")]
    UnsupportedResponse(String),
    #[error("{0}")]
    InvalidField(String),
    #[error("{0}")]
    RequestCancelled(String),
    #[error("{0}")]
    RequestTimeout(String),
}

impl From<HerdrControlError> for HerdrControlFailure {
    fn from(error: HerdrControlError) -> Self {
        let (kind, code) = match &error {
            HerdrControlError::TransportDisconnected(_) => {
                (HerdrControlFailureKind::TransportDisconnected, None)
            }
            HerdrControlError::MalformedResponse(_) => {
                (HerdrControlFailureKind::MalformedResponse, None)
            }
            HerdrControlError::ProtocolError(code, _) => {
                (HerdrControlFailureKind::ProtocolError, Some(code.clone()))
            }
            HerdrControlError::UnsupportedResponse(_) => {
                (HerdrControlFailureKind::UnsupportedResponse, None)
            }
            HerdrControlError::InvalidField(_) => (HerdrControlFailureKind::InvalidField, None),
            HerdrControlError::RequestCancelled(_) => {
                (HerdrControlFailureKind::RequestCancelled, None)
            }
            HerdrControlError::RequestTimeout(_) => (HerdrControlFailureKind::RequestTimeout, None),
        };
        Self {
            kind,
            code,
            message: error.to_string(),
        }
    }
}

static CONTROL_SEQUENCES: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();

fn control_sequences() -> &'static Mutex<HashMap<String, u64>> {
    CONTROL_SEQUENCES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn next_request_id(client_key: &str) -> String {
    let sequence = {
        let mut sequences = control_sequences().lock();
        let sequence = sequences.entry(client_key.to_owned()).or_default();
        *sequence += 1;
        let sequence = *sequence;
        drop(sequences);
        sequence
    };
    format!("android_{sequence}")
}

pub(crate) async fn request_on_runtime(
    connection: Arc<HerdrConnection>,
    request: HerdrControlRequest,
) -> Result<HerdrControlResult, HerdrControlError> {
    let request_id = next_request_id(connection.client_key());
    connection.core().await?.control(request, &request_id).await
}

/// The reverse-control surface preserves fields newer than the native UI model.
pub(crate) async fn request_json_on_runtime(
    connection: Arc<HerdrConnection>,
    method: &str,
    params: Value,
    timeout_ms: u64,
) -> Result<Value, HerdrControlError> {
    let core = connection.core().await?;
    tokio::time::timeout(
        std::time::Duration::from_millis(timeout_ms),
        core.request_json(method, params, &next_request_id(connection.client_key())),
    )
    .await
    .map_err(|_| {
        HerdrControlError::RequestTimeout(
            "core request timed out; its outcome may be unknown".into(),
        )
    })?
}
