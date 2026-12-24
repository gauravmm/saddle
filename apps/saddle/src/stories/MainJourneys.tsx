import { useState } from 'react';
import { View } from 'react-native';

import { ConnectionScreen } from '../components/ConnectionScreen';
import type { LauncherRemote } from '../services/sessionLauncher';
import { HerdScreen } from '../components/HerdScreen';
import {
  compareAgentStatusPriority,
  type HerdHostQueue,
  type HerdQueueAgent,
} from '../herdQueue';
import { initialLatencyWarningState } from '../lib/latencyWarning';
import { LATENCY_HISTORY_WINDOW_MS, type LatencySample } from '../hooks/useLiveHostTelemetry';
import type {
  AgentStatus,
  ConnectionProfile,
  HostProfile,
} from '../types';
import SettingsJourney from './SettingsJourney';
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

const demoFolders: Record<string, string[]> = {
  '/': ['home', 'opt', 'var'],
  '/home': ['dev'],
  '/home/dev': ['Downloads', 'projects', 'scratch'],
  '/home/dev/projects': ['api-server', 'docs', 'whip-xr'],
  '/home/dev/projects/whip-xr': ['apps', 'packages', 'rust', 'tools'],
};
const demoRemote: LauncherRemote = {
  execute: () => Promise.resolve('saddle-agent:codex\nsaddle-agent:claude\nsaddle-agent:pi\nsaddle-probe-complete'),
  listDirectory: (path = '/home/dev') => Promise.resolve({
    path,
    entries: (demoFolders[path] ?? []).map(name => ({
      name, kind: 'directory', path: (path === '/' ? '' : path) + '/' + name,
    })),
  }),
};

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
    connected: true,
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

const demoTelemetry = new Map(Object.entries({
  cherusci: [13, 14, 13, 15, 16, 14, 13, 14, 15, 14, 13, 14],
  orchard: [28, 30, 34, null, null, 39, 31, 29, 33, 36, 31, 32],
}).map(([id, values]) => [id, {
  latencyMs: values[values.length - 1],
  latencyHistory: demoLatencyHistory(values),
  latencyWarning: initialLatencyWarningState,
}]));

// Render the unified M3 Tonal Feed with local state in place of host storage and SSH.
export function MainJourneys({ singleHost = false, initialSettings = false, onOpenBrowser = ignore }: { singleHost?: boolean; initialSettings?: boolean; onOpenBrowser?: () => void }) {
  const [hosts, setHosts] = useState(() => initialHosts.map(host =>
    host.id === 'build' ? { ...host, lastConnectedAt: new Date(Date.now() - 83 * 60_000).toISOString() } : host,
  ));
  const [connectedIds, setConnectedIds] = useState<string[]>(singleHost ? ['cherusci'] : ['cherusci', 'orchard']);
  const [closed, setClosed] = useState<string[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [lastSeen] = useState(() => Date.now() - 67 * 60_000);
  const [page, setPage] = useState<'feed' | 'settings' | 'add'>(initialSettings ? 'settings' : 'feed');
  const [terminalTab, setTerminalTab] = useState<{ tab: string; hostId: string; cwd: string } | null>(null);

  const connect = (host: HostProfile) => {
    setConnectedIds(prev => (prev.includes(host.id) ? prev : [...prev, host.id]));
    setPage('feed');
  };

  if (page === 'settings') {
    return <SettingsJourney onBack={() => setPage('feed')} onNewHost={() => setPage('add')} />;
  }
  if (page === 'add') {
    return (
      <ConnectionScreen
        initialProfile={draft}
        hosts={hosts}
        connecting={false}
        error={null}
        onCancel={() => setPage('feed')}
        onSave={host => {
          setHosts([host, ...hosts.filter(item => item.id !== host.id)]);
          setPage('feed');
        }}
        onConnect={connect}
        onConfirmUnknownHost={() => Promise.resolve(false)}
        onTrustHost={complete}
      />
    );
  }
  if (terminalTab)
    return <Terminal {...terminalTab} onExit={() => setTerminalTab(null)} />;

  const queues = hosts
    .filter(host => connectedIds.includes(host.id))
    .map(host => host.id === 'orchard' && !singleHost
      ? { ...queueFor(host), connected: false, pending: 'reconnecting' as const, lastActivityMs: lastSeen }
      : queueFor(host))
    .map(queue => ({
      ...queue,
      agents: queue.agents.filter(agent => !closed.includes(queue.id + '/' + agent.workspace_id)),
      tabs: queue.tabs.filter(tab => !closed.includes(queue.id + '/' + tab.workspace_id)),
      workspaces: queue.workspaces.filter(space => !closed.includes(queue.id + '/' + space.workspace_id)).map(space => ({
        ...space, label: names[queue.id + '/' + space.workspace_id] ?? space.label,
      })),
    }));
  // In the app the native core orders this list.
  const agents: HerdQueueAgent[] = queues
    .flatMap(queue =>
      queue.agents.map((agent, i) => ({
        hostId: queue.id,
        hostLabel: queue.label,
        agent,
        workspaceLabel: names[queue.id + '/' + agent.workspace_id] ?? agent.workspace_id,
        tabLabel: queue.tabs[i].label,
        primaryLabel: queue.tabs[i].label,
      })),
    )
    .sort((a, b) =>
      compareAgentStatusPriority(a.agent.agent_status, b.agent.agent_status),
    );

  return (
    <View className="flex-1 bg-background">
      <HerdScreen
        queues={queues}
        agents={agents}
        savedHosts={hosts}
        telemetry={demoTelemetry}
        agentCommand="codex"
        getLauncherRemote={() => demoRemote}
        onConnectSavedHost={connect}
        onOpenBrowser={onOpenBrowser}
        onOpenSettings={() => setPage('settings')}
        onCreateWorkspace={(hostId, cwd) => {
          setTerminalTab({ tab: cwd.split('/').pop() || 'Shell', hostId, cwd });
          return complete();
        }}
        onAddPane={(hostId, spaceId, tab) => {
          setTerminalTab({ tab, hostId, cwd: '/home/dev/' + spaceId });
          return complete();
        }}
        onCloseSpace={(hostId, spaceId) => {
          setClosed(previous => [...previous, hostId + '/' + spaceId]);
          return complete();
        }}
        onRenameSpace={(hostId, spaceId, label) => {
          setNames(previous => ({ ...previous, [hostId + '/' + spaceId]: label }));
          return complete();
        }}
        onCloseTab={complete}
        onRefresh={complete}
        onOpenTerminal={(hostId, agent) =>
          setTerminalTab({
            hostId, cwd: agent.cwd ?? '/home/dev',
            tab: queues.find(queue => queue.id === hostId)?.tabs.find(tab => tab.tab_id === agent.tab_id)?.label ?? 'Shell',
          })
        }
        onOpenFiles={ignore}
        onStartServer={complete}
        onCheckHerdr={unavailable}
        onInstallHerdr={complete}
        onOpenHerdrInstallation={ignore}
        herdrInstallations={{}}
        onOpenSshShell={hostId => setTerminalTab({ hostId, cwd: '/home/dev', tab: 'Shell' })}
      />
    </View>
  );
}
