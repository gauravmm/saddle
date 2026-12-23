import { useState } from 'react';
import { View } from 'react-native';

import { ConnectionScreen } from '../components/ConnectionScreen';
import { HerdScreen } from '../components/HerdScreen';
import {
  compareAgentStatusPriority,
  type HerdHostQueue,
  type HerdQueueAgent,
} from '../herdQueue';
import { LATENCY_HISTORY_WINDOW_MS, type LatencySample } from '../hooks/useLiveHostTelemetry';
import { aggregateAgentStatus } from '../lib/agentStatusAggregate';
import type {
  AgentStatus,
  ConnectionProfile,
  HostProfile,
} from '../types';
import { Terminal } from './TerminalJourney';

const ignore = () => undefined;
const complete = () => Promise.resolve();
const unavailable = (): Promise<never> =>
  Promise.reject(new Error('This action is unavailable in the offline recording.'));

function profile(name: string): HostProfile {
  const id = name.toLowerCase();
  return {
    id,
    name,
    machineIcon: name === 'Orchard' ? 'server' : 'monitor',
    host: id + '.example',
    port: '22',
    username: 'dev',
    authMode: 'key',
    herdrCommand: 'hc',
    sessionName: 'default',
    createdAt: '2026-10-01',
    updatedAt: '2026-10-01',
  };
}

const initialHosts = [
  'Cherusci',
  'Orchard',
  'Build',
  'Workshop',
].map(profile);

const draft: ConnectionProfile = {
  ...profile('Studio'),
  authMode: 'password',
  secret: '',
  passphrase: '',
};

type DemoTask = readonly [
  workspace: string,
  label: string,
  status: AgentStatus,
  agent: string,
  activity?: string,
];

const tasksByHost: Record<string, readonly DemoTask[]> = {
  cherusci: [
    ['whip-xr', 'Check keyboard & XR viewport', 'blocked', 'codex', 'Approve npm test -- viewport?'],
    ['whip-xr', 'Compare XR pitch dead-zone', 'working', 'pi'],
    ['docs', 'Update quick start guide', 'idle', 'codex'],
  ],
  orchard: [
    ['herdr-core', 'Regenerate OpenRPC client', 'working', 'claude'],
    ['docs', 'Publish release notes', 'done', 'claude'],
    ['api-server', 'Review database migration', 'idle', ''],
  ],
};

function queueFor(host: HostProfile): HerdHostQueue {
  const hostTasks = tasksByHost[host.id] ?? [
    ['workspace', `Shell on ${host.name}`, 'idle', ''],
  ];
  const tabs = hostTasks.map(([workspace, label, status], index) => ({
    workspace_id: workspace,
    tab_id: `${host.id}-tab-${index}`,
    label,
    number: index + 1,
    pane_count: 1,
    focused: index === 0,
    agent_status: status,
  }));
  const spaces = [...new Set(tabs.map(tab => tab.workspace_id))];
  return {
    id: host.id,
    label: host.name,
    address: host.host,
    running: true,
    refreshing: false,
    tabs,
    workspaces: spaces.map((label, index) => {
      const members = tabs.filter(tab => tab.workspace_id === label);
      return {
        workspace_id: label,
        label,
        number: index + 1,
        focused: index === 0,
        pane_count: members.length,
        tab_count: members.length,
        active_tab_id: members[0].tab_id,
        agent_status: members[0].agent_status,
      };
    }),
    agents: tabs.map((tab, index) => ({
      pane_id: `${host.id}-pane-${index}`,
      terminal_id: `${host.id}-terminal-${index}`,
      workspace_id: tab.workspace_id,
      tab_id: tab.tab_id,
      focused: tab.focused,
      agent: hostTasks[index][3],
      title: hostTasks[index][4],
      agent_status: tab.agent_status,
      revision: 1,
      cwd: '/home/dev/' + tab.workspace_id.toLowerCase(),
    })),
  };
}

const DEMO_NOW_MS = 1_797_928_000_000;

function demoLatencyHistory(values: readonly (number | null)[]): readonly LatencySample[] {
  const stepMs = LATENCY_HISTORY_WINDOW_MS / Math.max(1, values.length - 1);
  return values.map((latencyMs, index) => ({
    timestampMs: DEMO_NOW_MS - LATENCY_HISTORY_WINDOW_MS + Math.round(index * stepMs),
    latencyMs,
  }));
}

const demoLatencyHistoryByHostId: Readonly<Record<string, readonly LatencySample[]>> = {
  cherusci: demoLatencyHistory([13, 14, 13, 15, 16, 14, 13, 14, 15, 14, 13, 14]),
  orchard: demoLatencyHistory([28, 30, 34, null, null, 39, 31, 29, 33, 36, 31, 32]),
};

// Render the unified M3 Tonal Feed with local state in place of host storage and SSH.
export function MainJourneys() {
  const [hosts, setHosts] = useState(initialHosts);
  const [connectedIds, setConnectedIds] = useState<string[]>(['cherusci', 'orchard']);
  const [selectedHostId, setSelectedHostId] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [terminalTab, setTerminalTab] = useState<string | null>(null);

  const connect = (host: HostProfile) => {
    setConnectedIds(prev => (prev.includes(host.id) ? prev : [...prev, host.id]));
    setAdding(false);
  };

  if (adding) {
    return (
      <ConnectionScreen
        initialProfile={draft}
        hosts={hosts}
        connecting={false}
        error={null}
        onCancel={() => setAdding(false)}
        onSave={host => {
          setHosts([host, ...hosts.filter(item => item.id !== host.id)]);
          setAdding(false);
        }}
        onConnect={connect}
        onConfirmUnknownHost={() => Promise.resolve(false)}
        onTrustHost={complete}
      />
    );
  }
  if (terminalTab)
    return <Terminal tab={terminalTab} onExit={() => setTerminalTab(null)} />;

  const queues = hosts
    .filter(host => connectedIds.includes(host.id))
    .map(queueFor);
  // In the app the native core scopes and orders this list.
  const agents: HerdQueueAgent[] = queues
    .filter(queue => !selectedHostId || queue.id === selectedHostId)
    .flatMap(queue =>
      queue.agents.map((agent, i) => ({
        hostId: queue.id,
        hostLabel: queue.label,
        agent,
        workspaceLabel: agent.workspace_id,
        tabLabel: queue.tabs[i].label,
        primaryLabel: queue.tabs[i].label,
      })),
    )
    .filter(item => !workspaceId || item.agent.workspace_id === workspaceId)
    .sort((a, b) =>
      compareAgentStatusPriority(a.agent.agent_status, b.agent.agent_status),
    );

  return (
    <View className="flex-1 bg-background">
      <HerdScreen
        queues={queues}
        agents={agents}
        sessions={queues.map(queue => ({
          hostId: queue.id,
          label: queue.label,
          status: 'ready',
          agentStatus: aggregateAgentStatus(
            queue.agents.map(agent => agent.agent_status),
            'unknown',
          ),
          terminalCount: 0,
        }))}
        savedHosts={hosts}
        connectedHostIds={connectedIds}
        latencyMsByHostId={{ cherusci: 14, orchard: 32 }}
        latencyHistoryByHostId={demoLatencyHistoryByHostId}
        selectedHostId={selectedHostId}
        workspaceFilterId={workspaceId}
        agentCommand="npm run typecheck"
        commandHistory={['git status --short', 'npm test -- viewport']}
        onSelectHost={hostId => {
          setSelectedHostId(hostId);
          setWorkspaceId(null);
        }}
        onWorkspaceFilterChange={(_hostId, id) => setWorkspaceId(id)}
        onCloseHost={ignore}
        onNewHost={() => setAdding(true)}
        onConnectSavedHost={connect}
        onOpenBrowser={ignore}
        onOpenSettings={ignore}
        onSelectWorkspace={ignore}
        onFocusWorkspace={complete}
        onCreateWorkspace={unavailable}
        onRenameWorkspace={complete}
        onCloseWorkspace={complete}
        onCloseTab={complete}
        onRefresh={complete}
        onOpenTerminal={(hostId, agent) =>
          setTerminalTab(
            queues
              .find(queue => queue.id === hostId)
              ?.tabs.find(tab => tab.tab_id === agent.tab_id)?.label ?? 'Shell',
          )
        }
        onOpenFiles={ignore}
        onLaunchTab={complete}
        onOpenSpace={complete}
        onStartServer={complete}
        onCheckHerdr={unavailable}
        onInstallHerdr={complete}
        onOpenHerdrInstallation={ignore}
        herdrInstallations={{}}
        onOpenSshShell={() => setTerminalTab('Shell')}
      />
    </View>
  );
}
