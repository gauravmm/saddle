//! Core protocol/domain semantics over caller-owned request and stream effects.
//! No executor, sockets, process spawning, clock, or application lifecycle.
use super::{
    Error,
    documents::{APP_DOCUMENT, Document, Documents},
    events::{Changes, DocumentKey, Notification, Snapshot},
    generated::{HelloResult, MachineView, Request, Response, SubscribeResult},
    projection::{self, Projection, View},
    wire::Kind,
};
use serde_json::Value;
use std::{
    collections::BTreeMap,
    fmt,
    future::Future,
    sync::{Mutex, MutexGuard},
};

#[derive(Clone, Debug, PartialEq)]
pub enum CallError<E> {
    Protocol(Error),
    Transport(E),
    Partial {
        operation: &'static str,
        completed: Vec<String>,
        cause: Box<Self>,
    },
}
impl<E> From<Error> for CallError<E> {
    fn from(error: Error) -> Self {
        Self::Protocol(error)
    }
}
impl<E: fmt::Display> fmt::Display for CallError<E> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Protocol(e) => e.fmt(f),
            Self::Transport(e) => e.fmt(f),
            Self::Partial {
                operation,
                completed,
                cause,
            } => write!(
                f,
                "{operation} partially completed for terminals [{}]: {cause}",
                completed.join(", ")
            ),
        }
    }
}
impl<E> CallError<E> {
    pub fn is_rpc_kind(&self, kind: &str) -> bool {
        matches!(self,Self::Protocol(Error::Rpc(error)) if error.data.as_ref().is_some_and(|data|data.kind==kind))
    }
    pub(crate) fn after(self, operation: &'static str, completed: Vec<String>) -> Self {
        if completed.is_empty() {
            self
        } else {
            Self::Partial {
                operation,
                completed,
                cause: Box::new(self),
            }
        }
    }
}

/// Implemented by the host's generation-fenced transport. A stream-producing
/// request returns an already claimed channel, whose owner must close it.
pub trait Transport: Sync {
    type Failure: fmt::Display + Send + Sync;
    fn rpc(
        &self,
        request: Request,
    ) -> impl Future<Output = Result<Response, CallError<Self::Failure>>> + Send;
    fn stream_send(
        &self,
        channel: u32,
        kind: Kind,
        payload: Vec<u8>,
    ) -> Result<(), CallError<Self::Failure>>;
    fn stream_close(&self, channel: u32) -> Result<(), CallError<Self::Failure>>;
}

/// Identities from the negotiated core and its connected machine registry.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct CoreRoutes {
    pub direct: String,
    pub machines: BTreeMap<String, String>,
    /// Clean herdr-app document versions. The empty key denotes this Core.
    pub documents: BTreeMap<String, u64>,
    pub machine_epoch: u64,
    /// Subscription addresses with their reported creation time. Never infer
    /// identity from a layout node, which can outlive its terminal.
    pub terminals: BTreeMap<String, u64>,
}

pub struct Client {
    pub(crate) state: Mutex<State>,
}
pub(crate) struct State {
    pub hello: HelloResult,
    pub snapshot: Snapshot,
    pub documents: Documents,
    pub machines: BTreeMap<String, String>,
    pub machine_epoch: u64,
    pub machine_refreshed: u64,
    has_downstreams: bool,
}

fn connected_machines(list: Vec<MachineView>) -> Result<BTreeMap<String, String>, Error> {
    let mut machines = BTreeMap::new();
    for machine in list {
        if machine.state == "connected"
            && !machine.name.is_empty()
            && !machine.id.is_empty()
            && machines.insert(machine.name, machine.id).is_some()
        {
            return Err(Error::InvalidMessage("duplicate machine alias".into()));
        }
    }
    Ok(machines)
}

impl Client {
    pub fn new(hello: HelloResult, subscription: SubscribeResult) -> Result<Self, Error> {
        super::validate_hello(&hello)?;
        let mut documents = Documents::default();
        documents.invalidate(
            DocumentKey {
                machine: None,
                name: APP_DOCUMENT.into(),
            },
            0,
        )?;
        Ok(Self {
            state: Mutex::new(State {
                hello,
                snapshot: Snapshot::new(subscription)?,
                documents,
                machines: BTreeMap::new(),
                machine_epoch: 1,
                machine_refreshed: 0,
                has_downstreams: false,
            }),
        })
    }
    pub(crate) fn state(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
    pub fn routes(&self) -> CoreRoutes {
        let state = self.state();
        let mut documents = BTreeMap::new();
        for (key, document) in state.documents.values() {
            if key.name != APP_DOCUMENT || state.documents.dirty().any(|dirty| dirty == key) {
                continue;
            }
            if let Some(alias) = &key.machine
                && (alias.is_empty()
                    || state.machine_epoch != state.machine_refreshed
                    || !state.machines.contains_key(alias))
            {
                continue;
            }
            documents.insert(key.machine.clone().unwrap_or_default(), document.version);
        }
        CoreRoutes {
            machine_epoch: state.machine_epoch,
            documents,
            terminals: state
                .snapshot
                .terminals()
                .iter()
                .map(|terminal| (terminal.address.clone(), terminal.created_ms))
                .collect(),
            direct: state.hello.core.id.clone(),
            machines: state.machines.clone(),
        }
    }
    pub fn projection(&self, view: &View) -> Result<Projection, Error> {
        let state = self.state();
        projection::project(
            &state.hello.version,
            &state.snapshot,
            &state.documents,
            view,
        )
    }
    pub fn needs_refresh(&self) -> bool {
        let state = self.state();
        state.machine_epoch != state.machine_refreshed || state.documents.dirty().next().is_some()
    }

    /// Check document freshness and project under one model lock. A notification
    /// arriving between a refresh and projection must not publish old geometry
    /// alongside a newer terminal list.
    pub fn projection_if_current(&self, view: &View) -> Result<Option<Projection>, Error> {
        let state = self.state();
        if state.machine_epoch != state.machine_refreshed
            || state.documents.dirty().next().is_some()
        {
            return Ok(None);
        }
        projection::project(
            &state.hello.version,
            &state.snapshot,
            &state.documents,
            view,
        )
        .map(Some)
    }

    pub fn apply_notifications(&self, notifications: Vec<Notification>) -> Result<Changes, Error> {
        let mut state = self.state();
        let mut all = Changes::default();
        for notification in notifications {
            let changes = state.snapshot.apply(notification)?;
            for (key, version) in &changes.documents {
                if key.name == APP_DOCUMENT
                    && state
                        .documents
                        .get(key)
                        .is_none_or(|document| document.version < *version)
                {
                    state.documents.invalidate(key.clone(), *version)?;
                }
            }
            if changes.refetch_documents {
                state.documents.invalidate_all();
            }
            if changes.machines {
                state.machine_epoch = state
                    .machine_epoch
                    .checked_add(1)
                    .ok_or(Error::Limit("machine revisions"))?;
            }
            all.terminals |= changes.terminals;
            all.refetch_documents |= changes.refetch_documents;
            all.machines |= changes.machines;
            all.documents.extend(
                changes
                    .documents
                    .into_iter()
                    .filter(|(key, _)| key.name == APP_DOCUMENT),
            );
            all.restarted.extend(changes.restarted);
        }
        drop(state);
        Ok(all)
    }

    /// Core 0.1.16 can stop forwarding without sending a machine event.
    /// Poll only configured gateways. A change revokes forwarding evidence
    /// until the usual terminal.list and per-alias document reads complete.
    pub async fn check_downstreams<T: Transport>(
        &self,
        io: &T,
    ) -> Result<bool, CallError<T::Failure>> {
        let (epoch, supports_machine_list) = {
            let state = self.state();
            if !state.has_downstreams || state.machine_epoch != state.machine_refreshed {
                return Ok(false);
            }
            (
                state.machine_epoch,
                state.hello.methods.iter().any(|m| m == "machine.list"),
            )
        };
        let response = if supports_machine_list {
            io.rpc(Request::machine_list(
                super::generated::MachineListParams::default(),
            ))
            .await
        } else {
            io.rpc(Request::terminal_list(
                super::generated::TerminalListParams::default(),
            ))
            .await
        };
        // Failed liveness reads also require fresh membership proof. They
        // cannot establish deletion or authorize a new downstream.
        let machines = match response {
            Ok(Response::MachineList(list)) => connected_machines(list.machines).ok(),
            Ok(Response::TerminalList(list)) => connected_machines(list.machines).ok(),
            _ => None,
        };
        let mut state = self.state();
        if state.machine_epoch != epoch || machines.as_ref() == Some(&state.machines) {
            return Ok(false);
        }
        state.machine_epoch = epoch
            .checked_add(1)
            .ok_or(Error::Limit("machine revisions"))?;
        drop(state);
        Ok(true)
    }

    pub async fn refresh<T: Transport>(&self, io: &T) -> Result<(), CallError<T::Failure>> {
        let epoch = {
            let state = self.state();
            (state.machine_epoch != state.machine_refreshed).then_some(state.machine_epoch)
        };
        if let Some(epoch) = epoch {
            let response = io
                .rpc(Request::terminal_list(
                    super::generated::TerminalListParams::default(),
                ))
                .await?;
            let Response::TerminalList(list) = response else {
                return Err(Error::InvalidMessage("expected terminal.list result".into()).into());
            };
            let mut state = self.state();
            if epoch != state.machine_epoch {
                return Err(Error::DocumentConflict.into());
            }
            state.has_downstreams = !list.machines.is_empty();
            let machines = connected_machines(list.machines)?;
            for (alias, id) in &machines {
                if state.machines.get(alias).is_some_and(|prior| prior != id) {
                    state.documents.forget_machine(alias);
                }
                let key = DocumentKey {
                    machine: Some(alias.clone()),
                    name: APP_DOCUMENT.into(),
                };
                state.documents.invalidate(key, 0)?;
            }
            let removed: Vec<_> = state
                .machines
                .keys()
                .filter(|key| !machines.contains_key(*key))
                .cloned()
                .collect();
            for machine in removed {
                state.documents.forget_machine(&machine);
            }
            state.machines = machines;
            state.machine_refreshed = epoch;
        }
        for _ in 0..4 {
            let keys: Vec<_> = { self.state().documents.dirty().cloned().collect() };
            if keys.is_empty() {
                return Ok(());
            }
            for key in keys {
                self.read_document(io, key).await?;
            }
        }
        if self.state().documents.dirty().next().is_some() {
            return Err(Error::DocumentConflict.into());
        }
        Ok(())
    }

    pub(crate) async fn read_document<T: Transport>(
        &self,
        io: &T,
        key: DocumentKey,
    ) -> Result<Document, CallError<T::Failure>> {
        let epoch = self.state().machine_epoch;
        let response = io
            .rpc(Request::doc_get(super::generated::DocGetParams {
                name: key.name.clone(),
                on: key.machine.clone(),
            }))
            .await?;
        let Response::DocGet(reply) = response else {
            return Err(Error::InvalidMessage("expected doc.get result".into()).into());
        };
        let document = Document::from_reply(*reply)?;
        let mut state = self.state();
        if key.machine.is_some() && state.machine_epoch != epoch {
            return Err(Error::DocumentConflict.into());
        }
        state.documents.apply(key, document.clone())?;
        drop(state);
        Ok(document)
    }

    pub(crate) async fn write_document<T: Transport>(
        &self,
        io: &T,
        edit: &super::edits::Edit,
    ) -> Result<(), CallError<T::Failure>> {
        let key = edit.key().clone();
        let mut base = { self.state().documents.get(&key).cloned() };
        for _ in 0..3 {
            let document = match base.take() {
                Some(document) => document,
                None => self.read_document(io, key.clone()).await?,
            };
            let value = edit.apply(&document.value)?;
            let params = document.write(&key, value.clone())?;
            match io.rpc(Request::doc_set(params)).await {
                Ok(Response::DocSet(result)) => {
                    self.state()
                        .documents
                        .acknowledge(key, &document, value, result.version)?;
                    return Ok(());
                }
                Ok(_) => return Err(Error::InvalidMessage("expected doc.set result".into()).into()),
                Err(error) if error.is_rpc_kind("conflict") => {
                    base = Some(self.read_document(io, key.clone()).await?);
                }
                Err(error) => return Err(error), // A lost acknowledgement is never replayed.
            }
        }
        Err(Error::DocumentConflict.into())
    }

    pub(crate) fn terminal(&self, address: &str) -> Result<super::generated::Terminal, Error> {
        self.state()
            .snapshot
            .terminal(address)
            .cloned()
            .ok_or(Error::NotFound("terminal"))
    }
    pub(crate) fn inserted(&self, value: Value) -> Result<(), Error> {
        self.state()
            .snapshot
            .insert_created(serde_json::from_value(value)?)
    }

    pub async fn request_json<T: Transport>(
        &self,
        io: &T,
        method: &str,
        params: Value,
        view: &mut View,
        nonce: &str,
    ) -> Result<Value, CallError<T::Failure>> {
        if method == "pane.report_agent_session" {
            #[derive(serde::Deserialize)]
            struct Identity {
                pane_id: String,
                agent: String,
                agent_session_id: String,
            }
            let identity: Identity = serde_json::from_value(params).map_err(Error::from)?;
            if identity.agent_session_id.is_empty()
                || super::projection::agent_kind(&identity.agent).is_none()
            {
                return Err(
                    Error::InvalidMessage("invalid provider conversation identity".into()).into(),
                );
            }
            let projection = self.projection(view)?;
            let pane = projection
                .panes
                .get(&identity.pane_id)
                .ok_or(Error::NotFound("pane"))?;
            let labels = [
                ("whip.transcript.agent".into(), identity.agent),
                ("whip.transcript.kind".into(), "id".into()),
                ("whip.transcript.value".into(), identity.agent_session_id),
            ]
            .into();
            io.rpc(Request::terminal_label(
                super::generated::TerminalLabelParams {
                    terminal: pane.terminal.clone(),
                    labels,
                },
            ))
            .await?;
            return Ok(serde_json::json!({"type":"ok"}));
        }
        if super::generated::METHODS.contains(&method) {
            let request = Request::from_method_params(method, params)?;
            if request.opens_channel() {
                return Err(Error::Unsupported("stream RPCs on a request-only interface").into());
            }
            return io.rpc(request).await?.as_value().map_err(Into::into);
        }
        // Request-only callers may use the canonical legacy-named operations.
        let mut action = params
            .as_object()
            .cloned()
            .ok_or_else(|| Error::InvalidMessage("control params must be an object".into()))?;
        action.insert("action".into(), Value::String(method.replace('.', "_")));
        let command = serde_json::from_value(Value::Object(action))
            .map_err(|_| Error::MissingMethod(method.into()))?;
        let mut result = serde_json::to_value(self.control(io, command, view, nonce).await?)
            .map_err(Error::from)?;
        if let Some(object) = result.as_object_mut()
            && let Some(kind) = object.remove("kind")
        {
            object.insert("type".into(), kind);
        }
        Ok(result)
    }
}
