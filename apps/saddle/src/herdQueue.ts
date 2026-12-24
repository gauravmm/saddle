import type { AgentControlView, AppPaneRoute, CoreAgentHierarchy } from 'react-native-saddle-ssh';
import type { TerminalSessionStatus } from './terminalSessions';
import { agentStatusPriority } from './lib/agentStatusPriority';
import type { AgentInfo, AgentStatus, PaneInfo, TabInfo, WorkspaceInfo } from './types';

export interface HerdHostQueue {
  profileId?: string;
  hiddenPaneIds?: readonly string[];
  // Core supports terminal labels even for panes that run a plain shell.
  pinnedTerminals?: readonly string[];
  connected: boolean;
  pending?: 'connecting' | 'reconnecting';
  lastActivityMs?: number;
  id: string;
  label: string;
  address: string;
  running: boolean;
  herdrEnabled?: boolean;
  refreshing: boolean;
  agents: AgentInfo[];
  workspaces: WorkspaceInfo[];
  tabs: TabInfo[];
}

export interface HerdQueueAgent {
  // Commands and client lookups always use the transport session and its original IDs.
  hostId: string;
  hostLabel: string;
  route?: Pick<AppPaneRoute, 'ownerSessionId' | 'ownerPaneId'> & { viaLabel: string };
  agent: AgentInfo;
  workspaceLabel: string;
  tabLabel: string;
  primaryLabel: string;
  paneLabel?: string;
  control?: AgentControlView;
  corePinned?: boolean;
  coreHierarchy?: CoreAgentHierarchy;
  terminalStatus?: TerminalSessionStatus;
  logicalTerminalId?: string;
}

export function herdMachineId(row: HerdQueueAgent) {
  return row.route?.ownerSessionId ?? row.hostId;
}

// A gateway's launcher can create local sessions. Never offer a forwarded
// workspace there, even when its owning machine is temporarily unreachable.
export function launcherQueue(queue: HerdHostQueue, rows: readonly HerdQueueAgent[]): HerdHostQueue {
  const forwarded = new Set<string>();
  for (const row of rows) {
    if (row.hostId === queue.id && row.route) forwarded.add(row.agent.workspace_id);
  }
  if (!forwarded.size) return queue;
  for (const row of rows) {
    if (row.hostId === queue.id && !row.route) forwarded.delete(row.agent.workspace_id);
  }
  return { ...queue, workspaces: queue.workspaces.filter(space => !forwarded.has(space.workspace_id)) };
}

export function compareAgentStatusPriority(a: AgentStatus, b: AgentStatus): number {
  return agentStatusPriority(a) - agentStatusPriority(b);
}

export function orderByAgentStatusPriority<T>(
  items: readonly T[],
  statusOf: (item: T) => AgentStatus,
  stateChangeSequenceOf?: (item: T) => number | undefined,
): T[] {
  return [...items].sort((a, b) => {
    const statusPriority = compareAgentStatusPriority(statusOf(a), statusOf(b));
    if (statusPriority !== 0 || !stateChangeSequenceOf) return statusPriority;

    const aSequence = stateChangeSequenceOf(a);
    const bSequence = stateChangeSequenceOf(b);
    if (aSequence === bSequence) return 0;
    if (aSequence === undefined) return 1;
    if (bSequence === undefined) return -1;
    return aSequence > bSequence ? -1 : 1;
  });
}

export function tabAgentStateChangeSequence(
  tab: Pick<TabInfo, 'tab_id' | 'agent_status'>,
  agents: readonly AgentInfo[],
): number | undefined {
  let latest: number | undefined;
  for (const agent of agents) {
    if (
      agent.tab_id !== tab.tab_id
      || agent.agent_status !== tab.agent_status
      || agent.state_change_seq === undefined
    ) {
      continue;
    }
    latest = latest === undefined
      ? agent.state_change_seq
      : Math.max(latest, agent.state_change_seq);
  }
  return latest;
}

// Core intentionally counts only agents and can merge several views of a
// terminal. The feed needs one target per pane, including non-agent programs.
export function paneRows(
  host: HerdHostQueue,
  panes: readonly PaneInfo[],
  agents: readonly HerdQueueAgent[],
): HerdQueueAgent[] {
  const hidden = new Set(host.hiddenPaneIds);
  const pinned = host.pinnedTerminals && new Set(host.pinnedTerminals);
  const byPane = new Map(agents.map(row => [row.agent.pane_id, row]));
  const byTerminal = new Map(agents.map(row => [row.agent.terminal_id, row]));
  const tabs = new Map(host.tabs.map(tab => [tab.tab_id, tab]));
  const spaces = new Map(host.workspaces.map(space => [space.workspace_id, space.label]));
  const positions = new Map<string, number>();
  const ordered = new Map<string, HerdQueueAgent>();
  for (const pane of panes) {
    if (hidden.has(pane.pane_id)) continue;
    const tab = tabs.get(pane.tab_id);
    const position = (positions.get(pane.tab_id) ?? 0) + 1;
    positions.set(pane.tab_id, position);
    const row = byPane.get(pane.pane_id);
    const shared = byTerminal.get(pane.terminal_id);
    const tabLabel = tab?.label || pane.label || pane.terminal_title_stripped || pane.terminal_id;
    let item = row ?? {
      hostId: host.id,
      hostLabel: host.label,
      agent: pane,
      workspaceLabel: spaces.get(pane.workspace_id) || '',
      tabLabel,
      primaryLabel: tabLabel,
      corePinned: shared?.corePinned ?? pinned?.has(pane.terminal_id),
      coreHierarchy: shared?.coreHierarchy,
      control: shared?.control,
    };
    // At cold start the cached snapshot may precede Core identification. Keep
    // its visible shortcuts read-only until the live projection takes over.
    if (!host.connected && item.corePinned === undefined && pane.state_labels?.['herdr.pinned']) {
      item = { ...item, corePinned: true };
    }
    ordered.set(pane.pane_id, tab && tab.pane_count > 1
      ? { ...item, paneLabel: `${position}/${tab.pane_count}` }
      : item);
  }
  // The core agent projection is ranked by attention. Use snapshot pane
  // order instead, retaining any rows ahead of the latest pane snapshot.
  for (const [id, row] of byPane) if (!hidden.has(id) && !ordered.has(id)) ordered.set(id, row);
  return [...ordered.values()];
}
