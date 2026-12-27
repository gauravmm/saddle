//! Product-specific Herdr Core (`hc`) terminal bridge lifecycle.

use std::collections::HashMap;
use std::sync::{
    Arc, OnceLock,
    atomic::{AtomicU64, Ordering},
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use herdr_protocol::hc::{
    self, client::Transport, generated::Response, session::StreamItem, wire::Kind,
};
use parking_lot::{Mutex, RwLock};

use crate::herdr_connection::HerdrConnection;

const DEFAULT_CLOSE_REASON: &str = "Herdr Core terminal attachment closed";

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum HerdrTerminalControlEvent {
    Closed { reason: Option<String> },
}

#[uniffi::export(with_foreign)]
pub trait HerdrTerminalEventSink: Send + Sync {
    #[allow(
        clippy::too_many_arguments,
        reason = "the UniFFI event callback mirrors the terminal frame wire fields"
    )]
    fn terminal_frame(
        &self,
        client_key: String,
        terminal_id: String,
        sequence: u64,
        width: u16,
        height: u16,
        full: bool,
        base64_bytes: String,
    );
    fn graphics_frame(&self, client_key: String, terminal_id: String, bytes: Vec<u8>);
    fn control(&self, client_key: String, terminal_id: String, event: HerdrTerminalControlEvent);
}

#[derive(Clone, Debug, thiserror::Error, uniffi::Error, PartialEq, Eq)]
pub enum HerdrBridgeError {
    #[error("{0}")]
    MalformedServerFrame(String),
    #[error("{0}")]
    BridgeUnavailable(String),
    #[error("Herdr bridge SSH transport is unavailable")]
    TransportUnavailable,
    #[error("{0}")]
    BridgeClosed(String),
}

#[derive(Clone, Debug)]
enum ProtocolState {
    Attached(String),
    Closing,
    Closed,
}

struct CoreAttachment {
    client: Arc<crate::hc_transport::Core>,
    channel: u32,
    geometry: Mutex<hc::terminal::Geometry>,
}

impl CoreAttachment {
    fn send(&self, kind: Kind, payload: Vec<u8>) -> Result<(), HerdrBridgeError> {
        self.client
            .stream_send(self.channel, kind, payload)
            .map_err(|e| HerdrBridgeError::BridgeClosed(e.to_string()))
    }
}

struct Bridge {
    id: u64,
    client_key: String,
    core: Mutex<Option<Arc<CoreAttachment>>>,
    state: Mutex<ProtocolState>,
}

pub(crate) type HerdrBridgeId = u64;

#[derive(Default)]
struct Registry {
    bridges: HashMap<u64, Arc<Bridge>>,
    active: HashMap<String, HashMap<String, u64>>,
}

impl Registry {
    fn active_id(&self, client_key: &str, terminal_id: &str) -> Option<u64> {
        self.active.get(client_key)?.get(terminal_id).copied()
    }

    fn insert_active(&mut self, client_key: String, terminal_id: String, bridge_id: u64) {
        self.active
            .entry(client_key)
            .or_default()
            .insert(terminal_id, bridge_id);
    }

    fn remove_active(&mut self, client_key: &str, terminal_id: &str) -> Option<u64> {
        let (removed, client_is_empty) = {
            let terminals = self.active.get_mut(client_key)?;
            let removed = terminals.remove(terminal_id);
            (removed, terminals.is_empty())
        };
        if client_is_empty {
            self.active.remove(client_key);
        }
        removed
    }
}

static NEXT_BRIDGE_ID: AtomicU64 = AtomicU64::new(1);
static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();
static EVENT_SINK: OnceLock<RwLock<Option<Arc<dyn HerdrTerminalEventSink>>>> = OnceLock::new();

fn registry() -> &'static Mutex<Registry> {
    REGISTRY.get_or_init(|| Mutex::new(Registry::default()))
}

fn event_sink() -> &'static RwLock<Option<Arc<dyn HerdrTerminalEventSink>>> {
    EVENT_SINK.get_or_init(|| RwLock::new(None))
}

fn active_bridge(client_key: &str, terminal_id: &str) -> Option<Arc<Bridge>> {
    let registry = registry().lock();
    registry
        .active_id(client_key, terminal_id)
        .and_then(|id| registry.bridges.get(&id))
        .cloned()
}

pub(crate) fn active_herdr_terminal_bridge_id(
    client_key: &str,
    terminal_id: &str,
) -> Option<HerdrBridgeId> {
    registry().lock().active_id(client_key, terminal_id)
}

fn remove_bridge(id: u64) {
    let mut registry = registry().lock();
    registry.active.retain(|_, terminals| {
        terminals.retain(|_, bridge_id| *bridge_id != id);
        !terminals.is_empty()
    });
    registry.bridges.remove(&id);
}

impl Bridge {
    fn close_stream(&self) {
        if let Some(core) = self.core.lock().take() {
            let _ = core.client.stream_close(core.channel);
        }
    }

    fn terminal_id(&self) -> Option<String> {
        match &*self.state.lock() {
            ProtocolState::Attached(terminal_id) => Some(terminal_id.clone()),
            ProtocolState::Closing | ProtocolState::Closed => None,
        }
    }

    fn is_active_for(&self, terminal_id: &str) -> bool {
        registry().lock().active_id(&self.client_key, terminal_id) == Some(self.id)
    }

    fn dispatch_terminal_frame(
        &self,
        terminal_id: &str,
        sequence: u64,
        geometry: hc::terminal::Geometry,
        full: bool,
        bytes: Vec<u8>,
        generation: u64,
    ) {
        if !self.is_active_for(terminal_id) {
            return;
        }
        crate::host_runtime::terminal_bridge_received_output(
            &self.client_key,
            terminal_id,
            self.id,
        );
        if crate::terminal_delivery::deliver_bytes(
            &self.client_key,
            terminal_id,
            &bytes,
            Some((sequence, full)),
            generation,
            (self.id, 0),
        ) {
            return;
        }
        let Some(sink) = event_sink().read().clone() else {
            return;
        };
        sink.terminal_frame(
            self.client_key.clone(),
            terminal_id.to_owned(),
            sequence,
            geometry.columns,
            geometry.rows,
            full,
            STANDARD.encode(bytes),
        );
    }

    fn emit_closed(&self, terminal_id: &str, reason: Option<String>) {
        let Some(sink) = event_sink().read().clone() else {
            return;
        };
        sink.control(
            self.client_key.clone(),
            terminal_id.to_owned(),
            HerdrTerminalControlEvent::Closed { reason },
        );
    }

    fn transport_closed(&self, reason: String, exited: bool) {
        let previous = {
            let mut state = self.state.lock();
            std::mem::replace(&mut *state, ProtocolState::Closed)
        };
        let was_active = match &previous {
            ProtocolState::Attached(terminal_id) => self.is_active_for(terminal_id),
            ProtocolState::Closing | ProtocolState::Closed => false,
        };
        remove_bridge(self.id);
        let reason = if reason.is_empty() {
            DEFAULT_CLOSE_REASON.to_owned()
        } else {
            reason
        };
        if let ProtocolState::Attached(terminal_id) = previous {
            if was_active && !exited {
                self.emit_closed(&terminal_id, Some(reason.clone()));
            }
            crate::host_runtime::terminal_bridge_closed(
                &self.client_key,
                &terminal_id,
                self.id,
                reason,
                exited,
            );
        }
    }

    fn close_transport(&self) {
        *self.state.lock() = ProtocolState::Closed;
        remove_bridge(self.id);
        self.close_stream();
    }
}

#[uniffi::export]
pub fn set_herdr_terminal_event_sink(sink: Arc<dyn HerdrTerminalEventSink>) {
    *event_sink().write() = Some(sink);
}

#[uniffi::export]
pub fn clear_herdr_terminal_event_sink() {
    *event_sink().write() = None;
}

fn require_active_bridge(
    client_key: &str,
    terminal_id: &str,
) -> Result<Arc<Bridge>, HerdrBridgeError> {
    active_bridge(client_key, terminal_id).ok_or_else(|| {
        HerdrBridgeError::BridgeUnavailable(format!(
            "Herdr bridge is not active for terminal {terminal_id}"
        ))
    })
}

#[allow(
    clippy::too_many_arguments,
    reason = "the existing terminal API supplies renderer geometry and an ownership fence"
)]
pub(crate) async fn start_bridge_on_runtime<F>(
    connection: Arc<HerdrConnection>,
    terminal_id: String,
    columns: u32,
    rows: u32,
    cell_width_px: u32,
    cell_height_px: u32,
    colors: Option<hc::terminal::Colors>,
    admit: impl FnOnce() -> bool,
    claim_active_bridge: F,
) -> Result<HerdrBridgeId, HerdrBridgeError>
where
    F: FnOnce(HerdrBridgeId) -> Result<(), HerdrBridgeError>,
{
    let mut geometry = hc::terminal::Geometry::new(columns, rows, [cell_width_px, cell_height_px])
        .map_err(|e| HerdrBridgeError::BridgeUnavailable(e.to_string()))?;
    geometry.colors = colors;
    let core = connection
        .core()
        .await
        .map_err(|e| HerdrBridgeError::BridgeUnavailable(e.to_string()))?;
    if !admit() {
        return Err(HerdrBridgeError::BridgeUnavailable(
            "Terminal route changed before attach".into(),
        ));
    }
    let Response::TerminalAttach(attached) = core
        .rpc(geometry.attach(terminal_id.clone(), false))
        .await
        .map_err(|e| HerdrBridgeError::BridgeUnavailable(e.to_string()))?
    else {
        return Err(HerdrBridgeError::MalformedServerFrame(
            "expected core attachment".into(),
        ));
    };
    let id = NEXT_BRIDGE_ID.fetch_add(1, Ordering::Relaxed);
    let attachment = Arc::new(CoreAttachment {
        client: core.clone(),
        channel: attached.channel,
        geometry: Mutex::new(geometry),
    });
    let bridge = Arc::new(Bridge {
        id,
        client_key: connection.client_key().into(),
        core: Mutex::new(Some(attachment.clone())),
        state: Mutex::new(ProtocolState::Attached(terminal_id.clone())),
    });
    if let Err(error) = claim_active_bridge(id) {
        bridge.close_stream();
        return Err(error);
    }
    {
        let mut registry = registry().lock();
        registry.bridges.insert(id, bridge.clone());
        registry.insert_active(bridge.client_key.clone(), terminal_id.clone(), id);
    }
    if let Err(error) = attachment.send(Kind::Focus, vec![1]) {
        bridge.close_transport();
        return Err(error);
    }
    let weak = Arc::downgrade(&bridge);
    tokio::spawn(async move {
        let mut sequence = 0u64;
        loop {
            let items = core.read_channel(attachment.channel).await;
            let Some(bridge) = weak.upgrade() else {
                let _ = core.stream_close(attachment.channel);
                return;
            };
            let items = match items {
                Ok(items) => items,
                Err(error) => {
                    bridge.transport_closed(error.to_string(), false);
                    bridge.close_stream();
                    return;
                }
            };
            for item in items {
                match item {
                    StreamItem::Data(bytes) => {
                        sequence = sequence.saturating_add(1);
                        let length = bytes.len();
                        let bridge = bridge.clone();
                        let terminal = terminal_id.clone();
                        let geometry = *attachment.geometry.lock();
                        // The native renderer can block when its bounded queue is
                        // full. That wait must never hold up RPC or other viewers.
                        let delivered = tokio::task::spawn_blocking(move || {
                            let generation =
                                crate::terminal_delivery::generation(&bridge.client_key, &terminal);
                            bridge.dispatch_terminal_frame(
                                &terminal,
                                sequence,
                                geometry,
                                sequence == 1,
                                bytes,
                                generation,
                            );
                        })
                        .await;
                        if delivered.is_err() {
                            core.fail(crate::herdr_api::HerdrControlError::TransportDisconnected(
                                "terminal delivery worker failed".into(),
                            ));
                            return;
                        }
                        if core.consumed(attachment.channel, length).is_err() {
                            return;
                        }
                    }
                    StreamItem::Closed(reason) => {
                        let exited = reason
                            .as_ref()
                            .is_some_and(|close| close.reason == "exited");
                        bridge.transport_closed(
                            format!("core terminal attachment closed: {reason:?}"),
                            exited,
                        );
                        bridge.close_stream();
                        return;
                    }
                }
            }
        }
    });
    Ok(id)
}

#[uniffi::export]
pub fn herdr_terminal_input(
    client_key: String,
    terminal_id: String,
    text: String,
) -> Result<(), HerdrBridgeError> {
    let bridge = require_active_bridge(&client_key, &terminal_id)?;
    let core = bridge
        .core
        .lock()
        .clone()
        .ok_or(HerdrBridgeError::TransportUnavailable)?;
    core.send(Kind::Data, text.into_bytes())
}

#[uniffi::export]
pub fn herdr_terminal_resize(
    client_key: String,
    terminal_id: String,
    columns: u32,
    rows: u32,
    cell_width_px: u32,
    cell_height_px: u32,
) -> Result<(), HerdrBridgeError> {
    let bridge = require_active_bridge(&client_key, &terminal_id)?;
    let core = bridge
        .core
        .lock()
        .clone()
        .ok_or(HerdrBridgeError::TransportUnavailable)?;
    let mut geometry = hc::terminal::Geometry::new(columns, rows, [cell_width_px, cell_height_px])
        .map_err(|e| HerdrBridgeError::BridgeUnavailable(e.to_string()))?;
    let mut current = core.geometry.lock();
    geometry.colors = current.colors;
    for (kind, bytes) in geometry
        .updates()
        .map_err(|e| HerdrBridgeError::BridgeUnavailable(e.to_string()))?
    {
        core.send(kind, bytes)?;
    }
    *current = geometry;
    drop(current);
    Ok(())
}

/// A palette change only updates viewer facts, keeping the dispatched cell
/// dimensions even if a new renderer measurement is still pending.
pub(crate) fn update_terminal_colors(
    client_key: &str,
    terminal_id: &str,
    bridge_id: HerdrBridgeId,
    colors: hc::terminal::Colors,
) -> Result<(), HerdrBridgeError> {
    let bridge = require_active_bridge(client_key, terminal_id)?;
    if bridge.id != bridge_id {
        return Err(HerdrBridgeError::TransportUnavailable);
    }
    let core = bridge
        .core
        .lock()
        .clone()
        .ok_or(HerdrBridgeError::TransportUnavailable)?;
    let mut current = core.geometry.lock();
    if current.colors == Some(colors) {
        return Ok(());
    }
    let next = hc::terminal::Geometry {
        colors: Some(colors),
        ..*current
    };
    let (kind, bytes) = next
        .facts()
        .map_err(|e| HerdrBridgeError::BridgeUnavailable(e.to_string()))?;
    core.send(kind, bytes)?;
    *current = next;
    drop(current);
    Ok(())
}

#[allow(
    clippy::too_many_arguments,
    reason = "the exported scroll function mirrors the compact terminal input protocol"
)]
#[uniffi::export]
pub fn herdr_terminal_scroll(
    client_key: String,
    terminal_id: String,
    up: bool,
    lines: u32,
    column: Option<f64>,
    row: Option<f64>,
    modifiers: u8,
) -> Result<(), HerdrBridgeError> {
    let _bridge = require_active_bridge(&client_key, &terminal_id)?;
    // Core sends ANSI output; its scrollback belongs to the local renderer, so
    // the exported signature is kept but the scroll itself is not forwarded.
    let _ = (up, lines, column, row, modifiers);
    Ok(())
}

pub(crate) fn focus_terminal(
    client_key: &str,
    terminal_id: &str,
    focused: bool,
) -> Result<(), HerdrBridgeError> {
    if let Some(bridge) = active_bridge(client_key, terminal_id)
        && let Some(core) = bridge.core.lock().clone()
    {
        core.send(Kind::Focus, vec![u8::from(focused)])?;
    }
    Ok(())
}

#[uniffi::export]
pub fn close_herdr_terminal_bridge(client_key: String, terminal_id: String) {
    let Some(bridge) = active_bridge(&client_key, &terminal_id) else {
        return;
    };
    {
        let mut registry = registry().lock();
        registry.remove_active(&client_key, &terminal_id);
    }
    *bridge.state.lock() = ProtocolState::Closing;
    bridge.close_transport();
}

pub(crate) fn close_owned_herdr_terminal_bridge(
    client_key: &str,
    terminal_id: &str,
    bridge_id: HerdrBridgeId,
) {
    let Some(bridge) = active_bridge(client_key, terminal_id) else {
        return;
    };
    if bridge.id != bridge_id {
        return;
    }
    {
        let mut registry = registry().lock();
        if registry.active_id(client_key, terminal_id) != Some(bridge_id) {
            return;
        }
        registry.remove_active(client_key, terminal_id);
    }
    *bridge.state.lock() = ProtocolState::Closing;
    bridge.close_transport();
}

#[uniffi::export]
pub fn close_all_herdr_terminal_bridges(client_key: String) {
    let bridges = {
        let registry = registry().lock();
        registry
            .bridges
            .values()
            .filter(|bridge| bridge.client_key == client_key)
            .cloned()
            .collect::<Vec<_>>()
    };
    for bridge in bridges {
        let _ = bridge.terminal_id();
        bridge.close_transport();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_registry_scopes_shared_terminal_ids_and_prunes_clients() {
        let mut registry = Registry::default();
        registry.insert_active("client-a".into(), "shared".into(), 1);
        registry.insert_active("client-b".into(), "shared".into(), 2);
        registry.insert_active("client-a".into(), "other".into(), 3);
        assert_eq!(registry.active_id("client-a", "shared"), Some(1));
        assert_eq!(registry.active_id("client-b", "shared"), Some(2));

        assert_eq!(registry.remove_active("client-a", "shared"), Some(1));
        assert!(registry.active.contains_key("client-a"));
        assert_eq!(registry.remove_active("client-a", "other"), Some(3));
        assert!(!registry.active.contains_key("client-a"));
        assert_eq!(registry.active_id("client-b", "shared"), Some(2));
    }
}
