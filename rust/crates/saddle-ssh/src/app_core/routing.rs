//! Share Core route selection between the application and Herd projections.
//! Only negotiated Core IDs establish identity. All transport operations still
//! address the unmodified source session, pane, tab and terminal.
use std::collections::{HashMap, HashSet};

use herdr_protocol::hc::{
    client::CoreRoutes,
    projection::{local_pane_id, workspace_on},
};

use super::sessions::{
    AppConnectionStatus, AppCoreState, AppPaneRoute, AppSession, AppSessionView,
};
use super::terminal_routes::TerminalSlots;
use crate::herdr_api::HerdrPaneInfo;
use crate::host_state::HostFreshness;

#[derive(Default)]
pub(super) struct Routes {
    // Core ID -> (offline, direct session ID). A live session sorts first.
    owners: HashMap<String, (bool, String)>,
    // Core ID -> (live gateway session ID, alias). Break ties by ID, never
    // by attention rank or session traversal order.
    gateways: HashMap<String, (String, String)>,
}

fn prefer_first<T: Ord>(map: &mut HashMap<String, T>, id: &str, value: T) {
    if map.get(id).is_none_or(|previous| value < *previous) {
        map.insert(id.to_owned(), value);
    }
}

pub(super) fn hidden_pane(terminal: &str, workspace: &str, hidden: &HashSet<String>) -> bool {
    let machine = terminal.rsplit_once('/').map_or("", |(name, _)| name);
    hidden.contains(machine) || hidden.iter().any(|name| workspace_on(workspace, name))
}

impl Routes {
    pub(super) fn record(
        &mut self,
        session: &str,
        routes: &CoreRoutes,
        live: bool,
        slots: &TerminalSlots,
    ) {
        let usable = |alias: &str, core: &str| {
            live && routes.documents.contains_key(alias) && slots.trusted(session, alias, core)
        };
        prefer_first(
            &mut self.owners,
            &routes.direct,
            (!usable("", &routes.direct), session.to_owned()),
        );
        for (alias, id) in &routes.machines {
            if !alias.is_empty() && !id.is_empty() && usable(alias, id) {
                prefer_first(&mut self.gateways, id, (session.to_owned(), alias.clone()));
            }
        }
    }

    pub(super) fn hidden(&self, session: &str, routes: &CoreRoutes) -> HashSet<String> {
        let mut hidden = HashSet::new();
        if let Some((offline, direct)) = self.owners.get(&routes.direct)
            && (direct != session || *offline && self.gateways.contains_key(&routes.direct))
        {
            hidden.insert(String::new());
        }
        for (alias, id) in &routes.machines {
            let selected = self.owners.get(id).is_none_or(|(offline, _)| *offline)
                && self
                    .gateways
                    .get(id)
                    .is_some_and(|(gateway, name)| gateway == session && name == alias);
            if !alias.is_empty() && !selected {
                hidden.insert(alias.clone());
            }
        }
        // Machine loss can precede removal of its terminal records. Core
        // projects those as synthetic tabs while subscription events drain.
        for address in routes.terminals.keys() {
            if let Some((alias, _)) = address.rsplit_once('/')
                && !routes.machines.contains_key(alias)
            {
                hidden.insert(alias.to_owned());
            }
        }
        hidden
    }

    fn pane(
        &self,
        known: &CoreRoutes,
        hidden: &HashSet<String>,
        pane: &HerdrPaneInfo,
        local: &HashMap<&str, &[HerdrPaneInfo]>,
    ) -> Option<AppPaneRoute> {
        let (alias, terminal) = pane.terminal_id.rsplit_once('/').unwrap_or_else(|| {
            let machine = known
                .machines
                .keys()
                .find(|name| workspace_on(&pane.workspace_id, name));
            (
                machine.map_or("", String::as_str),
                pane.terminal_id.as_str(),
            )
        });
        let selected = !hidden_pane(&pane.terminal_id, &pane.workspace_id, hidden);
        let core = if alias.is_empty() {
            if selected {
                return None;
            }
            &known.direct
        } else {
            known.machines.get(alias)?
        };
        let (_, owner) = self.owners.get(core)?;
        let owner_pane_id = if alias.is_empty() {
            pane.pane_id.clone()
        } else {
            local_pane_id(
                pane,
                alias,
                terminal,
                local.get(owner.as_str()).copied().unwrap_or_default(),
            )
        };
        Some(AppPaneRoute {
            owner_session_id: owner.clone(),
            owner_pane_id,
            selected,
        })
    }
}

fn observe(session: &mut AppSession, view: &AppSessionView, slots: &mut TerminalSlots) -> bool {
    let mut changed = false;
    let mut live = false;
    if view.connection_status == AppConnectionStatus::Ready
        && view.host_state.as_ref().is_some_and(|host| {
            host.freshness == HostFreshness::Fresh
                && !host.needs_resync
                && host.sync_status == crate::host_state::HostSyncStatus::Synced
                && host.snapshot.is_some()
        })
        && let Some(route) = session
            .runtime
            .as_ref()
            .and_then(|runtime| runtime.core_routes())
        && !route.direct.is_empty()
        && slots.observe(session, &route)
    {
        // Remember the verified identity while cached panes survive a disconnect.
        changed = session.last_routes.as_ref() != Some(&route);
        session.last_routes = Some(route);
        if let Some(generation) = view
            .host_state
            .as_ref()
            .map(|host| host.connection_generation)
        {
            changed |= slots.retire_stale_session_slots(&session.id, generation);
        }
        live = true;
    }
    if session
        .runtime
        .as_ref()
        .is_some_and(|runtime| runtime.route_trust_failed())
    {
        slots.block_host(session);
    }
    let next = (view.connection_status, live);
    let previous = session.observed_route_state.replace(next);
    changed || previous.is_some_and(|old| old != next)
}

fn panes(view: &AppSessionView) -> &[HerdrPaneInfo] {
    view.host_state
        .as_ref()
        .and_then(|host| host.snapshot.as_ref())
        .map_or(&[], |snapshot| snapshot.panes.as_slice())
}

pub(super) fn sessions(state: &mut AppCoreState) -> Vec<(AppSessionView, HashSet<String>)> {
    let mut routes = Routes::default();
    let mut changed = false;
    let mut views: Vec<_> = state
        .sessions
        .iter_mut()
        .map(|session| {
            let view = session.view();
            changed |= observe(session, &view, &mut state.terminal_slots);
            view
        })
        .collect();
    // A route can change while pane data and the terminal rail stay identical.
    if changed {
        state.bump_revision();
    }
    // Evaluate trust only after observing every host, including direct key failures.
    for session in &state.sessions {
        if let Some(known) = &session.last_routes {
            let live = session.observed_route_state.is_some_and(|(_, live)| live);
            routes.record(&session.id, known, live, &state.terminal_slots);
        }
    }
    state.terminal_slots.project(&state.sessions, &mut views);
    let local: HashMap<_, _> = views.iter().map(|v| (v.id.as_str(), panes(v))).collect();
    let decisions: Vec<_> = state
        .sessions
        .iter()
        .zip(&views)
        .map(|(session, view)| {
            let Some(known) = &session.last_routes else {
                return Default::default();
            };
            let mut hidden = routes.hidden(&session.id, known);
            for pane in panes(view) {
                if let Some((alias, _)) = pane.terminal_id.rsplit_once('/')
                    && !known.machines.contains_key(alias)
                {
                    hidden.insert(alias.to_owned());
                }
            }
            if hidden.is_empty() && known.machines.is_empty() {
                return Default::default();
            }
            let entries = panes(view)
                .iter()
                .filter_map(|p| {
                    routes
                        .pane(known, &hidden, p, &local)
                        .or_else(|| {
                            hidden_pane(&p.terminal_id, &p.workspace_id, &hidden).then(|| {
                                AppPaneRoute {
                                    owner_session_id: session.id.clone(),
                                    owner_pane_id: p.pane_id.clone(),
                                    selected: false,
                                }
                            })
                        })
                        .map(|entry| (p.pane_id.clone(), entry))
                })
                .collect();
            (entries, hidden)
        })
        .collect();
    views
        .into_iter()
        .zip(decisions)
        .map(|(mut view, (entries, hidden))| {
            view.pane_routes = entries;
            (view, hidden)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pane(id: &str, terminal: &str, workspace: &str) -> HerdrPaneInfo {
        serde_json::from_value(serde_json::json!({
            "pane_id": id, "terminal_id": terminal, "workspace_id": workspace,
            "tab_id": "tab", "focused": false, "agent_status": "idle", "revision": 1
        }))
        .unwrap()
    }

    #[test]
    fn dirty_then_removed_alias_cannot_hide_cached_owner_or_show_stale_gateway_rows() {
        let mut gateway = CoreRoutes {
            direct: "a".into(),
            machines: [("lab".into(), "b".into())].into(),
            documents: [(String::new(), 1)].into(),
            terminals: [("lab/t1".into(), 42)].into(),
            ..Default::default()
        };
        let owner = CoreRoutes {
            direct: "b".into(),
            documents: [(String::new(), 2)].into(),
            ..Default::default()
        };
        let visible = |gateway: &CoreRoutes| {
            let mut routes = Routes::default();
            routes.record("A", gateway, true, &TerminalSlots::default());
            routes.record("B", &owner, false, &TerminalSlots::default());
            (
                !routes.hidden("A", gateway).contains("lab"),
                !routes.hidden("B", &owner).contains(""),
            )
        };
        assert_eq!(visible(&gateway), (false, true));
        gateway.documents.insert("lab".into(), 3);
        assert_eq!(visible(&gateway), (true, false));
        gateway.machines.clear();
        assert_eq!(visible(&gateway), (false, true));
    }

    #[test]
    fn direct_loss_and_recovery_keep_one_owner_across_aliases_and_gateways() {
        let gateway = CoreRoutes {
            direct: "a".into(),
            documents: [(String::new(), 1), ("lab".into(), 2), ("labs".into(), 3)].into(),
            machines: [("lab".into(), "b".into()), ("labs".into(), "other".into())].into(),
            ..Default::default()
        };
        let direct = CoreRoutes {
            direct: "b".into(),
            documents: [(String::new(), 1)].into(),
            ..Default::default()
        };
        let owner = pane("hc:p:0:1:w1:t1:n", "t1", "hc:w:0:1:w");
        let remote = pane("hc:p:3:lab1:w1:t1:n", "lab/t1", "hc:w:3:lab1:w");
        let workspace_only = pane(&remote.pane_id, "t1", &remote.workspace_id);
        let other = pane("hc:p:4:labs1:w1:t1:n", "labs/t1", "hc:w:4:labs1:w");
        for online in [true, false, true] {
            let mut routes = Routes::default();
            routes.record("Z", &gateway, true, &TerminalSlots::default());
            routes.record("B", &direct, online, &TerminalSlots::default());
            routes.record("A", &gateway, true, &TerminalSlots::default());
            let resolve = |session, route, p| {
                routes.pane(route, &routes.hidden(session, route), p, &HashMap::new())
            };
            let expected = |selected| {
                Some(AppPaneRoute {
                    owner_session_id: "B".into(),
                    owner_pane_id: owner.pane_id.clone(),
                    selected,
                })
            };
            assert_eq!(resolve("A", &gateway, &remote), expected(!online));
            assert_eq!(resolve("A", &gateway, &workspace_only), expected(!online));
            assert_eq!(resolve("Z", &gateway, &remote), expected(false));
            assert_eq!(
                resolve("B", &direct, &owner),
                if online { None } else { expected(false) }
            );
            assert_eq!(resolve("A", &gateway, &other), None);
        }
    }

    #[test]
    fn fallback_addresses_and_embedded_panes_resolve_to_the_winning_direct_session() {
        let gateway = CoreRoutes {
            direct: "a".into(),
            documents: [(String::new(), 1), ("lab".into(), 2), ("labs".into(), 3)].into(),
            machines: [("lab".into(), "b".into())].into(),
            ..Default::default()
        };
        let direct = CoreRoutes {
            direct: "b".into(),
            documents: [(String::new(), 1)].into(),
            ..Default::default()
        };
        let mut routes = Routes::default();
        routes.record("A", &gateway, true, &TerminalSlots::default());
        routes.record("B", &direct, false, &TerminalSlots::default());
        routes.record("C", &direct, true, &TerminalSlots::default());
        let remote = pane(
            "hc:p:3:lab14:whip-terminals15:terminal:lab/t115:terminal:lab/t1",
            "lab/t1",
            "hc:w:3:lab14:whip-terminals",
        );
        let fallback = routes
            .pane(
                &gateway,
                &routes.hidden("A", &gateway),
                &remote,
                &HashMap::new(),
            )
            .unwrap();
        assert_eq!(
            fallback.owner_pane_id,
            "hc:p:0:14:whip-terminals11:terminal:t111:terminal:t1"
        );
        let owner = pane("hc:p:0:1:w1:t1:n", "t1", "hc:w:0:1:w");
        let embedded = pane("hc:p:0:1:x1:t1:n", "lab/t1", "hc:w:0:1:x");
        let local = [("C", std::slice::from_ref(&owner))].into();
        let direct_route = routes
            .pane(&direct, &routes.hidden("B", &direct), &owner, &local)
            .unwrap();
        assert_eq!(direct_route.owner_session_id, "C");
        assert!(!direct_route.selected);
        assert_eq!(
            routes.pane(&gateway, &routes.hidden("A", &gateway), &embedded, &local),
            Some(direct_route)
        );
    }
}
