import { useRef, useState } from 'react';
import { View, type ViewInstance } from 'react-native';

import { BottomNavigation } from '../components/BottomNavigation';
import { ConnectionScreen } from '../components/ConnectionScreen';
import { HerdScreen } from '../components/HerdScreen';
import { HostsScreen } from '../components/HostsScreen';
import type { HerdHostQueue, HerdQueueAgent } from '../herdQueue';
import type {
  AgentStatus,
  AppTab,
  ConnectionProfile,
  HostProfile,
} from '../types';
import { Terminal } from './Terminal.stories';

const ignore = () => undefined;
const complete = () => Promise.resolve();
const unavailable = (): Promise<never> =>
  Promise.reject(new Error('This action is unavailable in the offline recording.'));

function profile(name: string): HostProfile {
  const id = name.toLowerCase();
  return {
    id,
    name,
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

const saved = [
  'Orchard',
  'Workshop',
  'Relay',
  'Build',
  'Archive',
  'Gateway',
  'Notebook',
  'Staging',
  'Bench',
  'Lab',
].map(profile);
const draft: ConnectionProfile = {
  ...profile('Studio'),
  authMode: 'password',
  secret: '',
  passphrase: '',
};

const tasks: [string, string, AgentStatus][] = [
  ['Whip', 'Check the keyboard overlay', 'blocked'],
  ['Orchard', 'Regenerate API client', 'working'],
  ['Whip', 'Compare viewport heights', 'working'],
  ['Docs', 'Publish release notes', 'done'],
  ['Orchard', 'Review database migration', 'idle'],
  ['Whip', 'Verify reconnect behavior', 'done'],
  ['Docs', 'Update quick start', 'idle'],
  ['Whip', 'Check font scaling', 'idle'],
];

function queueFor(host: HostProfile): HerdHostQueue {
  const tabs = tasks.map(([workspace, label, status], index) => ({
    workspace_id: workspace,
    tab_id: `tab-${index}`,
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
      pane_id: `pane-${index}`,
      terminal_id: `terminal-${index}`,
      workspace_id: tab.workspace_id,
      tab_id: tab.tab_id,
      focused: tab.focused,
      agent: 'codex',
      agent_status: tab.agent_status,
      revision: 1,
      cwd: '/home/dev/' + tab.workspace_id.toLowerCase(),
    })),
  };
}

// Render production screens with local state in place of host storage and SSH.
export function MainJourneys() {
  const [hosts, setHosts] = useState(saved);
  const [adding, setAdding] = useState(false);
  const [tab, setTab] = useState<AppTab>('hosts');
  const [queue, setQueue] = useState<HerdHostQueue | null>(null);
  const [space, setSpace] = useState<string | null>(null);
  const target = useRef<ViewInstance>(null);

  const connect = (host: HostProfile) => {
    setQueue(queueFor(host));
    setSpace(null);
    setAdding(false);
    setTab('herd');
  };
  const open = () => setTab('terminal');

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
          setTab('hosts');
        }}
        onConnect={connect}
        onConfirmUnknownHost={() => Promise.resolve(false)}
        onTrustHost={complete}
      />
    );
  }
  if (tab === 'terminal') return <Terminal />;

  const agents: HerdQueueAgent[] = queue
    ? queue.agents
        .map((agent, i) => ({
          hostId: queue.id,
          hostLabel: queue.label,
          agent,
          workspaceLabel: agent.workspace_id,
          tabLabel: queue.tabs[i].label,
          primaryLabel: queue.tabs[i].label,
        }))
        .filter(item => !space || item.agent.workspace_id === space)
    : [];

  return (
    <View className="flex-1">
      <View ref={target} className="flex-1">
        {tab === 'herd' && queue ? (
          <HerdScreen
            queues={[queue]}
            agents={agents}
            sessions={[]}
            selectedHostId={queue.id}
            workspaceFilterId={space}
            agentCommand="npm run typecheck"
            commandHistory={['git status --short', 'npm test -- viewport']}
            onSelectHost={ignore}
            onWorkspaceFilterChange={(_, id) => setSpace(id)}
            onCloseHost={() => setTab('hosts')}
            onNewHost={() => setAdding(true)}
            onSelectWorkspace={ignore}
            onFocusWorkspace={complete}
            onCreateWorkspace={unavailable}
            onRenameWorkspace={unavailable}
            onCloseWorkspace={unavailable}
            onCloseTab={unavailable}
            onRefresh={complete}
            onOpenTerminal={open}
            onOpenFiles={ignore}
            onLaunchTab={() => Promise.resolve(open())}
            onOpenSpace={() => Promise.resolve(open())}
            onStartServer={unavailable}
            onCheckHerdr={unavailable}
            onInstallHerdr={unavailable}
            onOpenHerdrInstallation={ignore}
            herdrInstallations={{}}
            onOpenSshShell={open}
          />
        ) : (
          <HostsScreen
            hosts={hosts}
            connectedHostIds={queue ? [queue.id] : []}
            error={null}
            credentialRecovery={{ state: 'none', count: 0 }}
            credentialRecoveryBusy={false}
            onAdd={() => setAdding(true)}
            onConnect={connect}
            onDisconnect={() => setQueue(null)}
            onDelete={ignore}
            onEdit={ignore}
            onManageGlobalKeychain={ignore}
            onUnlockCredentials={() => Promise.resolve(false)}
          />
        )}
      </View>
      <BottomNavigation
        activeTab={tab}
        blurTarget={target}
        onSelect={next => {
          if (next === 'hosts' || (queue && next !== 'more')) setTab(next);
        }}
      />
    </View>
  );
}
