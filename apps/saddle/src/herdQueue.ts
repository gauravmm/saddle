import type { AgentControlView, CoreAgentHierarchy } from 'react-native-saddle-ssh';
import type { TerminalSessionStatus } from './terminalSessions';
import { agentStatusPriority } from './lib/agentStatusPriority';
import type { AgentInfo, AgentStatus, PaneInfo, TabInfo, WorkspaceInfo } from './types';

export interface HerdHostQueue {
  profileId?: string;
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
  hostId: string;
  hostLabel: string;
  agent: AgentInfo;
  workspaceLabel: string;
  tabLabel: string;
  primaryLabel: string;
  control?: AgentControlView;
  corePinned?: boolean;
  coreHierarchy?: CoreAgentHierarchy;
  terminalStatus?: TerminalSessionStatus;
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

// Plain shells have panes but no agent. Keep them reachable from the feed
// without adding them to Core's agent membership or notification counts.
export function shellRows(host: HerdHostQueue, panes: readonly PaneInfo[]): HerdQueueAgent[] {
  const seen = new Set(host.agents.map(agent => agent.terminal_id));
  const tabs = new Map(host.tabs.map(tab => [tab.tab_id, tab]));
  const spaces = new Map(host.workspaces.map(space => [space.workspace_id, space.label]));
  const rows: HerdQueueAgent[] = [];
  for (const pane of panes) {
    const tab = tabs.get(pane.tab_id);
    if (!tab || pane.agent || seen.has(pane.terminal_id)) continue;
    seen.add(pane.terminal_id);
    const tabLabel = tab.label || pane.label || pane.terminal_title_stripped || pane.terminal_id;
    rows.push({
      hostId: host.id,
      hostLabel: host.label,
      agent: pane,
      workspaceLabel: spaces.get(pane.workspace_id) || '',
      tabLabel,
      primaryLabel: tabLabel,
    });
  }
  return rows;
}
