//! Terminal admission is separate from the display owner. A healthy attached
//! route stays selected even when a more direct route becomes available.
use super::sessions::{AppCore, AppCoreState, AppSession, AppSessionView};
use crate::herdr_api::HerdrPaneInfo;
use parking_lot::Mutex;
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, OnceLock, Weak},
};

#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct AppTerminalRoute {
    pub logical_id: String,
    pub forwarded: bool,
    pub eligible: bool,
    pub selected: bool,
    pub attached: bool,
    pub ticket: String,
}

#[derive(Debug)]
struct Slot {
    session: String,
    terminal: String,
    releasing: bool,
    session_generation: Option<u64>,
}

impl Slot {
    fn matches(&self, session: &str, terminal: &str) -> bool {
        self.session == session && self.terminal == terminal
    }
}

#[derive(Default)]
pub(super) struct TerminalSlots {
    active: HashMap<String, Slot>,
    // Connection generation and runtime counters can start over on cold launch.
    session_nonce: OnceLock<uuid::Uuid>,
    epoch: u64,
    // Only direct observations of a lifetime disappearing can retire it.
    retired: HashSet<String>,
    blocked: HashSet<String>,
    aliases: HashMap<(String, String), String>,
}

fn owner_key(core: &str, local: &str, created: u64) -> String {
    format!("core:{:?}", (core, local, created))
}

impl TerminalSlots {
    pub(super) fn owns(&self, session: &str, terminal: &str) -> bool {
        self.active
            .values()
            .any(|slot| slot.matches(session, terminal))
    }

    pub(super) fn block_host(&mut self, session: &AppSession) {
        if let Some(known) = &session.last_routes {
            self.blocked.insert(known.direct.clone());
        }
    }

    pub(super) fn observe(
        &mut self,
        session: &AppSession,
        next: &herdr_protocol::hc::client::CoreRoutes,
    ) -> bool {
        if let Some(previous) = &session.last_routes {
            if previous.direct != next.direct {
                self.block_host(session);
                return false;
            }
            if next.documents.contains_key("") {
                for (address, created) in &previous.terminals {
                    if !address.contains('/')
                        && *created > 0
                        && next.terminals.get(address) != Some(created)
                    {
                        self.retired
                            .insert(owner_key(&previous.direct, address, *created));
                    }
                }
            }
        }
        self.blocked.remove(&next.direct);
        for (alias, owner) in &next.machines {
            self.aliases
                .entry((session.id.clone(), alias.clone()))
                .or_insert_with(|| owner.clone());
        }
        true
    }

    pub(super) fn retire_stale_session_slots(
        &mut self,
        session: &str,
        current_generation: u64,
    ) -> bool {
        let before = self.active.len();
        self.active.retain(|_, slot| {
            slot.releasing
                || slot.session != session
                || slot
                    .session_generation
                    .is_none_or(|generation| generation == current_generation)
        });
        let changed = self.active.len() != before;
        if changed {
            self.epoch = self.epoch.saturating_add(1);
        }
        changed
    }

    pub(super) fn forget(&mut self, session: &str, terminal: Option<&str>) -> bool {
        if terminal.is_none() {
            self.aliases.retain(|(source, _), _| source != session);
        }
        let before = self.active.len();
        self.active.retain(|_, slot| {
            slot.session != session || terminal.is_some_and(|id| id != slot.terminal)
        });
        let changed = self.active.len() != before;
        if changed {
            self.epoch = self.epoch.saturating_add(1);
        }
        changed
    }

    pub(super) fn trusted(&self, session: &str, alias: &str, core: &str) -> bool {
        !self.blocked.contains(core)
            && (alias.is_empty()
                || self
                    .aliases
                    .get(&(session.into(), alias.into()))
                    .is_none_or(|verified| verified == core))
    }

    fn route(
        &self,
        session: &AppSession,
        view: &AppSessionView,
        pane: &HerdrPaneInfo,
    ) -> Option<AppTerminalRoute> {
        let known = session.last_routes.as_ref()?;
        let host = view.host_state.as_ref()?;
        let address = &pane.terminal_id;
        let (alias, local) = address.rsplit_once('/').unwrap_or(("", address));
        let forwarded = !alias.is_empty();
        let core = if forwarded {
            known.machines.get(alias)?
        } else {
            &known.direct
        };
        let created = *known.terminals.get(address)?;
        // Use the owner's address and require equal creation metadata before
        // matching aliases. Never merge unversioned terminals across profiles.
        let incarnation = session
            .runtime
            .as_ref()
            .map(|runtime| runtime.runtime_incarnation());
        let logical_id = if created == 0 {
            format!(
                "session:{:?}",
                (
                    self.session_nonce.get_or_init(uuid::Uuid::new_v4),
                    &session.id,
                    incarnation,
                    address,
                    host.connection_generation
                )
            )
        } else {
            owner_key(core, local, created)
        };
        let slot = self
            .active
            .get(&logical_id)
            .filter(|slot| slot.matches(&session.id, address));
        let version = known.documents.get(alias);
        let eligible = session.observed_route_state.is_some_and(|(_, live)| live)
            && version.is_some()
            && self.trusted(&session.id, alias, core)
            && !self.retired.contains(&logical_id)
            && !slot.is_some_and(|slot| slot.releasing);
        let ticket = format!(
            "{:?}",
            (
                self.epoch,
                &session.id,
                address,
                &logical_id,
                incarnation,
                host.connection_generation,
                host.sync_generation,
                known.machine_epoch,
                version,
            )
        );
        Some(AppTerminalRoute {
            logical_id,
            forwarded,
            eligible,
            ticket,
            selected: false,
            attached: slot.is_some(),
        })
    }

    pub(super) fn project(&self, sessions: &[AppSession], views: &mut [AppSessionView]) {
        for (session, view) in sessions.iter().zip(views.iter_mut()) {
            let snapshot = view.host_state.as_ref().and_then(|h| h.snapshot.as_ref());
            if let Some(snapshot) = snapshot {
                view.terminal_routes = snapshot
                    .panes
                    .iter()
                    .filter_map(|p| {
                        self.route(session, view, p)
                            .map(|route| (p.pane_id.clone(), route))
                    })
                    .collect();
            }
            // A disconnected machine may disappear from the gateway snapshot.
            // Preserve the rail and draft under the original, inert identity.
            for entry in &mut view.terminal_rail.terminals {
                let Some((logical_id, _)) = self
                    .active
                    .iter()
                    .find(|(_, slot)| slot.matches(&view.id, &entry.terminal_id))
                else {
                    continue;
                };
                // agent.start can replace a prewarmed shell in the same layout
                // pane. Keep the old slot inert without shadowing the new target.
                if snapshot.is_some_and(|snapshot| {
                    snapshot.panes.iter().any(|pane| {
                        pane.pane_id == entry.pane_id && pane.terminal_id != entry.terminal_id
                    })
                }) {
                    entry.pane_id = format!("detached:{logical_id}");
                }
                let route = view
                    .terminal_routes
                    .entry(entry.pane_id.clone())
                    .or_insert_with(|| AppTerminalRoute {
                        logical_id: logical_id.clone(),
                        forwarded: entry.terminal_id.contains('/'),
                        eligible: false,
                        selected: false,
                        attached: true,
                        ticket: String::new(),
                    });
                if route.logical_id != *logical_id {
                    route.logical_id.clone_from(logical_id);
                    route.ticket.clear();
                    route.attached = true;
                    route.eligible = false;
                }
                if entry.state == super::TerminalUiState::Error
                    || (entry.state == super::TerminalUiState::Disconnected
                        && entry.reconnect_attempt > 0)
                {
                    route.eligible = false;
                }
            }
        }
        select(views);
    }

    #[cfg(test)]
    fn reserve(
        &mut self,
        session: &str,
        terminal: &str,
        route: &AppTerminalRoute,
        ticket: Option<&str>,
    ) -> Result<Option<Slot>, ()> {
        self.reserve_with_generation(session, terminal, route, None, ticket)
    }

    fn reserve_with_generation(
        &mut self,
        session: &str,
        terminal: &str,
        route: &AppTerminalRoute,
        session_generation: Option<u64>,
        ticket: Option<&str>,
    ) -> Result<Option<Slot>, ()> {
        if !route.eligible || !route.selected || ticket.is_some_and(|t| t != route.ticket) {
            return Err(());
        }
        if let Some(slot) = self.active.get(&route.logical_id) {
            if slot.releasing {
                return Err(());
            }
            if slot.matches(session, terminal) {
                return Ok(None);
            }
            // A background restore or retry cannot replace an existing slot.
            // Only the current explicitly claimed alternate may take it over.
            if ticket.is_none() {
                return Err(());
            }
        }
        if self
            .active
            .values()
            .any(|slot| slot.matches(session, terminal))
        {
            return Err(());
        }
        let replacing = self.active.contains_key(&route.logical_id);
        if replacing {
            self.epoch = self.epoch.saturating_add(1);
        }
        Ok(self.active.insert(
            route.logical_id.clone(),
            Slot {
                session: session.into(),
                terminal: terminal.into(),
                releasing: replacing,
                session_generation: route
                    .logical_id
                    .starts_with("session:")
                    .then_some(session_generation)
                    .flatten(),
            },
        ))
    }
}

fn select(views: &mut [AppSessionView]) {
    let mut best = HashMap::new();
    for view in views.iter() {
        for route in view.terminal_routes.values().filter(|route| route.eligible) {
            let rank = (
                !route.attached,
                route.forwarded,
                view.id.clone(),
                route.ticket.clone(),
            );
            let winner = best
                .entry(route.logical_id.clone())
                .or_insert_with(|| rank.clone());
            if rank < *winner {
                *winner = rank;
            }
        }
    }
    for view in views {
        for route in view.terminal_routes.values_mut() {
            route.selected = best
                .get(&route.logical_id)
                .is_some_and(|(_, _, session, ticket)| {
                    session == &view.id && ticket == &route.ticket
                });
        }
    }
}

impl AppCoreState {
    fn candidate(
        &mut self,
        session: &str,
        pane: Option<&str>,
        terminal: Option<&str>,
    ) -> Option<(HerdrPaneInfo, AppTerminalRoute)> {
        let (view, _) = super::routing::sessions(self)
            .into_iter()
            .find(|(view, _)| view.id == session)?;
        let target = view
            .host_state
            .as_ref()?
            .snapshot
            .as_ref()?
            .panes
            .iter()
            .find(|p| {
                pane.is_none_or(|id| id == p.pane_id)
                    && terminal.is_none_or(|id| id == p.terminal_id)
            })?;
        // Recovery may retry the same proven route even when a failed
        // terminal channel makes another path preferable for a user reopen.
        if terminal.is_some() && self.terminal_slots.owns(session, &target.terminal_id) {
            let source = self.sessions.iter().find(|s| s.id == session)?;
            let mut route = self.terminal_slots.route(source, &view, target)?;
            if !route.attached || !route.eligible {
                return None;
            }
            route.selected = true;
            return Some((target.clone(), route));
        }
        let route = view.terminal_routes.get(&target.pane_id)?;
        Some((target.clone(), route.clone()))
    }

    // Admission and presentation must agree even if the next runtime snapshot
    // loses the replacement before the UI asks for the updated projection.
    fn claim_pane(
        &mut self,
        session: &str,
        pane: &HerdrPaneInfo,
        route: &AppTerminalRoute,
        ticket: &str,
    ) -> Result<Option<Slot>, ()> {
        let target = self
            .sessions
            .iter_mut()
            .find(|s| s.id == session)
            .ok_or(())?;
        let generation = target
            .view()
            .host_state
            .as_ref()
            .map(|host| host.connection_generation);
        let previous = self.terminal_slots.reserve_with_generation(
            session,
            &pane.terminal_id,
            route,
            generation,
            Some(ticket),
        )?;
        if target.select_terminal_pane(pane) || !route.attached {
            self.bump_revision();
        }
        Ok(previous)
    }

    pub(super) fn admit(
        &mut self,
        session: &str,
        pane: Option<&str>,
        terminal: Option<&str>,
    ) -> bool {
        let Some((target, route)) = self.candidate(session, pane, terminal) else {
            // Offline cached layouts can be browsed before there is a live Core.
            return terminal.is_none()
                && self
                    .sessions
                    .iter()
                    .any(|s| s.id == session && s.last_routes.is_none());
        };
        let generation = self
            .sessions
            .iter()
            .find(|s| s.id == session)
            .and_then(|s| s.view().host_state.map(|host| host.connection_generation));
        if self
            .terminal_slots
            .reserve_with_generation(session, &target.terminal_id, &route, generation, None)
            .is_err()
        {
            return false;
        }
        if !route.attached {
            self.bump_revision();
        }
        true
    }
}

#[derive(Clone)]
pub(crate) struct TerminalRouteGate {
    state: Weak<Mutex<AppCoreState>>,
    session: String,
}

impl TerminalRouteGate {
    pub(super) fn new(state: &Arc<Mutex<AppCoreState>>, session: &str) -> Self {
        Self {
            state: Arc::downgrade(state),
            session: session.to_owned(),
        }
    }

    pub(crate) fn admit(&self, incarnation: u64, terminal: &str) -> bool {
        let Some(state) = self.state.upgrade() else {
            return false;
        };
        let mut state = state.lock();
        let current = state.sessions.iter().any(|session| {
            session.id == self.session
                && session
                    .runtime
                    .as_ref()
                    .is_some_and(|runtime| runtime.runtime_incarnation() == incarnation)
        });
        current && state.admit(&self.session, None, Some(terminal))
    }

    pub(crate) fn active_terminal(&self, incarnation: u64) -> Option<String> {
        let state = self.state.upgrade()?;
        let state = state.lock();
        state
            .sessions
            .iter()
            .find(|session| {
                session.id == self.session
                    && session
                        .runtime
                        .as_ref()
                        .is_some_and(|runtime| runtime.runtime_incarnation() == incarnation)
            })
            .and_then(|session| session.terminal_rail.view().active_terminal_id)
    }
}

#[uniffi::export]
impl AppCore {
    pub fn claim_terminal_route(
        &self,
        session_id: String,
        pane_id: String,
        ticket: String,
    ) -> bool {
        let mut state = self.state.lock();
        let Some((pane, route)) = state.candidate(&session_id, Some(&pane_id), None) else {
            return false;
        };
        let Ok(previous) = state.claim_pane(&session_id, &pane, &route, &ticket) else {
            return false;
        };
        let Some(previous) = previous else {
            return true;
        };
        let runtime = state
            .sessions
            .iter_mut()
            .find(|s| s.id == previous.session)
            .and_then(|session| {
                session.terminal_rail.close(&previous.terminal);
                session.runtime.clone()
            });
        drop(state);
        // Closing the old transport may reenter AppCore. Hold the new slot in
        // reserve until the previous runtime has removed its retry intent.
        if let Some(runtime) = runtime {
            runtime.close_terminal(previous.terminal);
        }
        let mut state = self.state.lock();
        let Some(slot) = state
            .terminal_slots
            .active
            .get_mut(&route.logical_id)
            .filter(|slot| slot.releasing && slot.matches(&session_id, &pane.terminal_id))
        else {
            return false;
        };
        slot.releasing = false;
        state.bump_revision();
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_core::{AppConnectionStatus, offline};
    use herdr_protocol::hc::client::CoreRoutes;

    fn hosts() -> Vec<AppSession> {
        [("B", "", "t1"), ("A", "lab", "lab/t1")]
            .into_iter()
            .map(|(session, alias, address)| {
                let mut fixture = offline::fixture();
                fixture["snapshot"]["panes"][0]["terminal_id"] = address.into();
                let core = AppCore::new();
                core.open_session(session.into(), session.into(), false);
                core.restore_cached_host(session.into(), fixture.to_string());
                let mut host = core.state.lock().sessions.pop().unwrap();
                host.last_routes = Some(CoreRoutes {
                    direct: session.into(),
                    machines: [("lab".into(), "B".into())].into(),
                    documents: [(alias.into(), 2)].into(),
                    machine_epoch: 1,
                    terminals: [(address.into(), 42)].into(),
                });
                host.observed_route_state = Some((AppConnectionStatus::Ready, true));
                host
            })
            .collect()
    }

    fn projected(slots: &TerminalSlots, sessions: &[AppSession]) -> [AppTerminalRoute; 2] {
        let mut views: Vec<_> = sessions.iter().map(AppSession::view).collect();
        slots.project(sessions, &mut views);
        [0, 1].map(|i| views[i].terminal_routes["one"].clone())
    }

    #[test]
    fn unversioned_identity_cannot_resolve_an_old_tap_after_restart() {
        let mut sessions = hosts();
        for session in &mut sessions {
            *session
                .last_routes
                .as_mut()
                .unwrap()
                .terminals
                .values_mut()
                .next()
                .unwrap() = 0;
        }
        let slots = TerminalSlots::default();
        let [direct, gateway] = projected(&slots, &sessions);
        assert_ne!(direct.logical_id, gateway.logical_id);
        assert_eq!(
            direct.logical_id,
            projected(&slots, &sessions)[0].logical_id
        );
        assert_ne!(
            direct.logical_id,
            projected(&TerminalSlots::default(), &sessions)[0].logical_id
        );
    }

    #[test]
    fn replacing_a_prewarmed_shell_does_not_mask_the_new_agent_in_the_same_pane() {
        let mut sessions = hosts();
        let mut slots = TerminalSlots::default();
        let [direct, _] = projected(&slots, &sessions);
        slots.reserve("B", "t1", &direct, None).unwrap();
        sessions[0]
            .last_routes
            .as_mut()
            .unwrap()
            .terminals
            .insert("t2".into(), 52);
        let mut views: Vec<_> = sessions.iter().map(AppSession::view).collect();
        views[0]
            .host_state
            .as_mut()
            .unwrap()
            .snapshot
            .as_mut()
            .unwrap()
            .panes[0]
            .terminal_id = "t2".into();
        slots.project(&sessions, &mut views);
        let replacement = &views[0].terminal_routes["one"];
        assert!(replacement.selected && replacement.eligible && !replacement.attached);
        let old_pane = &views[0].terminal_rail.terminals[0].pane_id;
        let old = &views[0].terminal_routes[old_pane];
        assert_eq!(old.logical_id, direct.logical_id);
        assert!(old.attached && !old.eligible);
    }

    #[test]
    fn claim_selects_the_new_rail_before_releasing_the_old_channel() {
        let mut state = AppCoreState {
            sessions: hosts(),
            ..Default::default()
        };
        let [direct, _] = projected(&state.terminal_slots, &state.sessions);
        state
            .terminal_slots
            .reserve("B", "t1", &direct, None)
            .unwrap();
        state.sessions[0].observed_route_state = None;
        state.sessions[1].terminal_rail.close("lab/t1");
        let [_, alternate] = projected(&state.terminal_slots, &state.sessions);
        let pane = state.sessions[1]
            .view()
            .host_state
            .unwrap()
            .snapshot
            .unwrap()
            .panes
            .remove(0);
        assert!(
            state
                .claim_pane("A", &pane, &alternate, "obsolete")
                .is_err()
        );
        assert!(state.terminal_slots.owns("B", "t1"));
        assert_ne!(
            state.sessions[1]
                .view()
                .terminal_rail
                .active_terminal_id
                .as_deref(),
            Some("lab/t1")
        );
        let previous = state
            .claim_pane("A", &pane, &alternate, &alternate.ticket)
            .unwrap()
            .unwrap();
        assert!(previous.matches("B", "t1"));
        let target = state.sessions[1].view();
        assert_eq!(
            target.terminal_rail.active_terminal_id.as_deref(),
            Some("lab/t1")
        );
        assert_eq!(target.selection.pane_id.as_deref(), Some("one"));
        assert!(!projected(&state.terminal_slots, &state.sessions)[1].eligible);
    }

    #[test]
    fn direct_return_does_not_steal_a_slot_and_only_a_fresh_explicit_claim_can_replace_it() {
        let mut sessions = hosts();
        let mut slots = TerminalSlots::default();
        let [direct, gateway] = projected(&slots, &sessions);
        assert_eq!(direct.logical_id, gateway.logical_id);
        assert!(direct.selected && !gateway.selected);
        sessions[0].observed_route_state = None;
        let [offline, alternate] = projected(&slots, &sessions);
        assert_eq!(offline.logical_id, direct.logical_id);
        assert!(!offline.eligible && alternate.selected);
        assert!(
            slots
                .reserve("A", "lab/t1", &alternate, Some(&alternate.ticket))
                .unwrap()
                .is_none()
        );
        sessions[0].observed_route_state = Some((AppConnectionStatus::Ready, true));
        let [returned, held] = projected(&slots, &sessions);
        assert!(!returned.selected && held.attached && held.selected);
        assert!(
            slots
                .reserve("B", "t1", &returned, Some(&returned.ticket))
                .is_err()
        );
        sessions[1].last_routes.as_mut().unwrap().documents.clear();
        sessions[0].last_routes.as_mut().unwrap().machine_epoch += 1;
        let [replacement, lost] = projected(&slots, &sessions);
        assert!(replacement.selected && lost.attached && !lost.eligible);
        assert!(slots.reserve("B", "t1", &replacement, None).is_err());
        assert!(
            slots
                .reserve("B", "t1", &replacement, Some(&returned.ticket))
                .is_err()
        );
        let previous = slots
            .reserve("B", "t1", &replacement, Some(&replacement.ticket))
            .unwrap()
            .unwrap();
        assert!(previous.matches("A", "lab/t1"));
        assert!(!slots.forget("A", Some("lab/t1")));
        assert!(!projected(&slots, &sessions)[0].eligible);
        assert!(slots.forget("B", Some("t1")));
        assert_ne!(projected(&slots, &sessions)[0].ticket, replacement.ticket);
    }

    #[test]
    fn terminal_address_reuse_cannot_take_over_an_existing_slot() {
        let mut sessions = hosts();
        let mut slots = TerminalSlots::default();
        let [before, _] = projected(&slots, &sessions);
        slots.reserve("B", "t1", &before, None).unwrap();
        sessions[0]
            .last_routes
            .as_mut()
            .unwrap()
            .terminals
            .insert("t1".into(), 43);
        let [after, alias] = projected(&slots, &sessions);
        // The old frame remains visible, but cannot attach to the new lifetime.
        assert_eq!(before.logical_id, after.logical_id);
        assert_eq!(alias.logical_id, after.logical_id);
        assert!(after.attached && !after.eligible);
        assert!(slots.reserve("B", "t1", &after, None).is_err());
    }

    #[test]
    fn disappearing_gateway_keeps_the_paused_slot_and_rail_for_explicit_handoff() {
        let mut hosts = hosts();
        let mut slots = TerminalSlots::default();
        hosts[0].observed_route_state = None;
        let [_, gateway] = projected(&slots, &hosts);
        slots.reserve("A", "lab/t1", &gateway, None).unwrap();
        hosts[0].observed_route_state = Some((AppConnectionStatus::Ready, true));
        hosts[1].last_routes.as_mut().unwrap().machines.clear();
        let mut snapshot = hosts[1].view().host_state.unwrap().snapshot.unwrap();
        snapshot.panes.remove(0);
        hosts[1]
            .terminal_rail
            .reconcile_slots(&snapshot, |id| slots.owns("A", id));
        let mut views: Vec<_> = hosts.iter().map(AppSession::view).collect();
        views[1].host_state.as_mut().unwrap().snapshot = Some(snapshot);
        slots.project(&hosts, &mut views);
        assert_eq!(
            views[1].terminal_rail.active_terminal_id.as_deref(),
            Some("lab/t1")
        );
        let lost = &views[1].terminal_routes["one"];
        assert!(lost.attached && !lost.eligible && !lost.selected);
        let alternate = &views[0].terminal_routes["one"];
        assert_eq!(alternate.logical_id, lost.logical_id);
        assert!(alternate.selected && alternate.eligible);
    }

    #[test]
    fn direct_retirement_and_identity_conflicts_fence_a_stale_gateway() {
        let mut hosts = hosts();
        let mut slots = TerminalSlots::default();
        let mut direct = hosts[0].last_routes.clone().unwrap();
        slots.block_host(&hosts[0]);
        assert!(!projected(&slots, &hosts)[1].eligible);
        assert!(slots.observe(&hosts[0], &direct));
        assert!(projected(&slots, &hosts)[1].eligible);
        direct.terminals.clear();
        assert!(slots.observe(&hosts[0], &direct));
        assert!(!projected(&slots, &hosts)[1].eligible);
        let mut fresh = TerminalSlots::default();
        direct.direct = "replacement".into();
        assert!(!fresh.observe(&hosts[0], &direct));
        assert!(!projected(&fresh, &hosts)[1].eligible);
        assert!(fresh.observe(&hosts[1], hosts[1].last_routes.as_ref().unwrap()));
        hosts[1]
            .last_routes
            .as_mut()
            .unwrap()
            .machines
            .insert("lab".into(), "other".into());
        assert!(!projected(&fresh, &hosts)[1].eligible);
    }

    #[test]
    fn a_failed_channel_on_a_live_host_offers_an_alternate_without_auto_takeover() {
        let mut sessions = hosts();
        let mut slots = TerminalSlots::default();
        let [direct, _] = projected(&slots, &sessions);
        slots.reserve("B", "t1", &direct, None).unwrap();
        sessions[0].terminal_rail.update_lifecycle(
            "t1",
            crate::HostTerminalState::Failed,
            true,
            None,
            1,
        );
        let [paused, next] = projected(&slots, &sessions);
        assert!(paused.attached && !paused.eligible && next.selected);
        assert!(slots.reserve("A", "lab/t1", &next, None).is_err());
    }

    #[test]
    fn zero_created_terminal_retires_old_generation_slot_on_reconnect() {
        let mut sessions = hosts();
        sessions[0]
            .last_routes
            .as_mut()
            .unwrap()
            .terminals
            .insert("t1".into(), 0);
        let mut slots = TerminalSlots::default();
        let [gen1, _] = projected(&slots, &sessions);
        assert!(gen1.logical_id.starts_with("session:"));
        slots
            .reserve_with_generation("B", "t1", &gen1, Some(1), None)
            .unwrap();
        assert!(slots.owns("B", "t1"));

        // Reconnect advances connection_generation to 2, changing the session-scoped logical_id.
        let mut gen2 = gen1.clone();
        gen2.logical_id = format!("{}-gen2", gen1.logical_id);
        gen2.attached = false;
        gen2.selected = true;
        gen2.eligible = true;
        // Without retiring the old generation slot, reservation would be blocked.
        assert!(
            slots
                .reserve_with_generation("B", "t1", &gen2, Some(2), None)
                .is_err()
        );
        assert!(slots.retire_stale_session_slots("B", 2));
        slots
            .reserve_with_generation("B", "t1", &gen2, Some(2), None)
            .unwrap();
        assert!(slots.owns("B", "t1"));

        // A releasing slot must not be retired mid-handoff.
        slots.active.get_mut(&gen2.logical_id).unwrap().releasing = true;
        assert!(!slots.retire_stale_session_slots("B", 3));
        assert!(slots.owns("B", "t1"));
    }
}
