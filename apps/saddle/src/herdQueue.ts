import type { AgentControlView, CoreAgentHierarchy } from 'react-native-saddle-ssh';
import type { TerminalSessionStatus } from './terminalSessions';
import { agentStatusPriority } from './lib/agentStatusPriority';
import type { AgentInfo, AgentStatus, TabInfo, WorkspaceInfo } from './types';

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
