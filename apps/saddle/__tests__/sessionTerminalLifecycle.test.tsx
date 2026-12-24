import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { appStorage } from '../src/services/appStorage';
import {
  createHostRuntime,
  HerdrAgentKind,
  type AgentControlView,
  type AppCoreProjection,
  type AppTerminalEntryProjection,
  type HostRuntimeConnection,
} from 'react-native-saddle-ssh';

import { useSessionTerminalLifecycle } from '../src/hooks/useSessionTerminalLifecycle';
import { HerdrClient } from '../src/services/HerdrClient';
import { recordOperationalDiagnostic } from '../src/services/operationalDiagnostics';
import type { ConnectionProfile, PaneInfo } from '../src/types';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native-saddle-ssh', () => ({
  ...require('./mockSaddleSsh').createMockWhipSshModule(),
  createHostRuntime: jest.fn(),
  getHostRuntime: jest.fn(),
}));
jest.mock('../src/services/appStorage', () => ({
  __esModule: true,
  appStorage: { getItem: jest.fn(), setItem: jest.fn() },
}));
jest.mock('../src/browser/registry', () => ({ browserRegistry: {} }));
jest.mock('../src/services/operationalDiagnostics', () => ({
  recordOperationalDiagnostic: jest.fn(),
  operationalErrorDetails: (error: Error) => ({ message: error.message }),
}));

const profile: ConnectionProfile = {
  id: 'host',
  name: 'Host',
  host: 'host.example.test',
  port: '22',
  username: 'test',
  authMode: 'password',
  secret: 'test',
  passphrase: '',
  herdrCommand: 'herdr',
  sessionName: 'main',
  createdAt: '',
  updatedAt: '',
};
const views: AgentControlView[] = [
  {
    terminalId: 'terminal',
    kind: HerdrAgentKind.Codex,
  },
];
let renderer: ReactTestRenderer;
let lifecycle: ReturnType<typeof useSessionTerminalLifecycle>;

function setup(
  client: HerdrClient,
  openPane = jest.fn(),
  terminals: AppTerminalEntryProjection[] = [],
) {
  const state: AppCoreProjection = {
    revision: 1,
    sessions: [
      {
        id: profile.id,
        hostId: profile.id,
        connectionStatus: 'connecting',
        reconnectAttempt: 0,
        selection: {},
        terminalRail: { terminals, resumeBlob: '' },
        agentControls: views,
      },
    ],
  };
  const options = {
    state,
    getState: () => state,
    appCore: {
      view: jest.fn(() => state),
    },
    commitAppCore: jest.fn(),
    runtimesRef: { current: new Map([[profile.id, { client, profile }]]) },
    terminals: {
      get: () => ({ sessions: terminals, activeTerminalId: null }),
      openPane,
    },
    navigation: { selectPane: jest.fn() },
    select: jest.fn(),
    t: (key: string) => key,
  } as unknown as Parameters<typeof useSessionTerminalLifecycle>[0];
  function Harness() {
    lifecycle = useSessionTerminalLifecycle(options);
    return null;
  }
  act(() => {
    renderer = create(<Harness />);
  });
  return Object.assign(
    async () => {
      options.state = { ...state, sessions: [...state.sessions] };
      await act(async () => {
        renderer.update(<Harness />);
      });
    },
    { options },
  );
}

function nativeRuntime() {
  const runtime = {
    status: () => ({ state: 'connected', generation: 1 }),
    requestHerdrApi: jest.fn(),
    agentPreferencesJson: jest.fn(() => '{"agents":[]}'),
    restoreAgentPreferences: jest.fn(),
    setMonitoringState: jest.fn(),
    detach: jest.fn(),
  };
  jest
    .mocked(createHostRuntime)
    .mockReturnValue(runtime as unknown as HostRuntimeConnection);
  return runtime;
}

beforeEach(() => {
  jest.mocked(appStorage.getItem).mockReset().mockResolvedValue(null);
  jest.mocked(appStorage.setItem).mockReset().mockResolvedValue(undefined);
  jest.mocked(recordOperationalDiagnostic).mockClear();
});
afterEach(() => {
  act(() => {
    renderer?.unmount();
  });
});

test('startup skips an unattached client and restores preferences once it attaches', async () => {
  const client = new HerdrClient();
  nativeRuntime();
  const update = setup(client);
  expect(appStorage.getItem).not.toHaveBeenCalled();

  await client.connect(profile);
  await update();
  expect(appStorage.getItem).toHaveBeenCalledWith(
    'whip.agent.preferences.v1.host',
  );
  expect(update.options.commitAppCore).toHaveBeenCalledWith(
    update.options.state,
  );
  expect(update.options.state.sessions[0].agentControls).toBe(views);
  jest.mocked(update.options.commitAppCore).mockClear();
  await update();
  expect(update.options.commitAppCore).not.toHaveBeenCalled();
});

test('cached terminals can be selected before SSH attaches without creating render targets or sending focus commands', () => {
  const client = new HerdrClient();
  const openPane = jest.fn();
  setup(client, openPane, [
    {
      terminalId: 'terminal',
      paneId: 'pane',
      title: 'Cached',
      kind: 'herdr',
      status: 'disconnected',
      reconnectAttempt: 0,
    },
  ]);
  const pane = { pane_id: 'pane', terminal_id: 'terminal' } as PaneInfo;
  expect(lifecycle.terminalTargets).toEqual([]);
  act(() => { lifecycle.openPaneTerminal(profile.id, pane, true); });
  expect(openPane).toHaveBeenCalledWith(profile.id, pane);
  expect(client.activeNative).toBeNull();
});

test('a stale feed row cannot open a replacement terminal even if its pane and terminal IDs are reused', () => {
  const openPane = jest.fn();
  const { options } = setup(new HerdrClient(), openPane);
  const session = options.state.sessions[0];
  const pane = {
    pane_id: 'pane', terminal_id: 't1', workspace_id: 'space', tab_id: 'tab',
    focused: false, agent_status: 'idle' as const, revision: 1,
  };
  session.hostState = {
    revision: 1, connectionGeneration: 1, syncGeneration: 1, syncStatus: 'synced',
    freshness: 'fresh', needsResync: false, focus: {},
    snapshot: { version: 'test', protocol: 1, agents: [], workspaces: [], panes: [pane], layouts: [], tabs: [] },
  };
  lifecycle.openAgentTerminal(profile.id, { ...pane, terminal_id: 'old' });
  const claim = jest.fn(() => {
    session.terminalRail.activeTerminalId = pane.terminal_id;
    session.terminalRail.terminals = [{
      terminalId: pane.terminal_id, paneId: pane.pane_id, kind: 'herdr',
      status: 'connecting', title: 'New', reconnectAttempt: 0,
    }];
    return true;
  });
  options.appCore.claimTerminalRoute = claim;
  session.terminalRoutes = { pane: {
    logicalId: 'new', ticket: 'proof', eligible: true, selected: true, attached: false, forwarded: false,
  } };
  lifecycle.openAgentTerminal(profile.id, pane, 'old');
  expect(claim).not.toHaveBeenCalled();
  expect(openPane).not.toHaveBeenCalled();
  lifecycle.openAgentTerminal(profile.id, pane, 'new');
  expect(claim).toHaveBeenCalledWith(profile.id, 'pane', 'proof');
  expect(openPane).not.toHaveBeenCalled();
  expect(options.select).toHaveBeenCalledWith(profile.id);
});

test('renderer targets follow the displayed tab status and fall back to the pane when tab metadata is absent', async () => {
  const client = new HerdrClient();
  nativeRuntime();
  await client.connect(profile);
  const update = setup(client, jest.fn(), [{
    terminalId: 'terminal', paneId: 'pane', title: 'Agent', kind: 'herdr',
    status: 'connected', reconnectAttempt: 0,
  }]);
  const pane: PaneInfo = {
    pane_id: 'pane', terminal_id: 'terminal', workspace_id: 'workspace', tab_id: 'tab',
    focused: true, agent_status: 'idle', revision: 1,
  };
  const snapshot = {
    version: 'test', protocol: 1, agents: [], workspaces: [], panes: [pane], layouts: [],
    tabs: [{
      tab_id: 'tab', workspace_id: 'workspace', label: 'Agent', number: 1,
      focused: true, pane_count: 2, label_is_custom: false, agent_status: 'blocked' as const,
    }],
  };
  const session = update.options.state.sessions[0];
  session.connectionStatus = 'ready';
  session.selection = { workspaceId: 'workspace' };
  session.hostState = {
    revision: 1, connectionGeneration: 1, syncGeneration: 1, syncStatus: 'synced',
    freshness: 'fresh', needsResync: false, focus: {}, snapshot,
  };
  await update();
  expect(lifecycle.terminalTargets).toEqual([expect.objectContaining({
    agentStatus: 'blocked', prewarm: true,
  })]);

  snapshot.tabs = [];
  pane.agent_status = 'done';
  await update();
  expect(lifecycle.terminalTargets).toEqual([expect.objectContaining({
    agentStatus: 'done', prewarm: true,
  })]);
});

function setupLaunch(client: HerdrClient, pane: Pick<PaneInfo, 'pane_id' | 'terminal_id'>) {
  const openPane = jest.fn();
  const { options } = setup(client, openPane);
  const session = options.state.sessions[0];
  const project = (terminalId: string) => {
    session.connectionStatus = 'ready';
    session.hostState = {
      revision: 1, connectionGeneration: 1, syncGeneration: 1, syncStatus: 'synced',
      freshness: 'fresh', needsResync: false, focus: {},
      snapshot: {
        version: 'test', protocol: 1, agents: [], workspaces: [], layouts: [], tabs: [],
        panes: [{
          pane_id: pane.pane_id, terminal_id: terminalId, workspace_id: 'space', tab_id: 'tab',
          focused: false, agent_status: 'idle', revision: 1,
        }],
      },
    };
    return session.hostState;
  };
  const fresh = project(pane.terminal_id);
  const refresh = jest.spyOn(client, 'refreshHostState').mockResolvedValue(fresh);
  const accept = jest.fn(state => { session.hostState = state; });
  options.runtimesRef.current.get(profile.id)!.acceptHostState = accept;
  const selectCreated = () => {
    session.terminalRail.activeTerminalId = pane.terminal_id;
    session.terminalRail.terminals = [{
      terminalId: pane.terminal_id, paneId: pane.pane_id, kind: 'herdr',
      status: 'connecting', title: 'New', reconnectAttempt: 0,
    }];
    return true;
  };
  openPane.mockImplementation(selectCreated);
  const claim = jest.fn(selectCreated);
  options.appCore.claimTerminalRoute = claim;
  return { options, session, openPane, refresh, accept, project, claim };
}

test('starting a shell opens the newly created pane on the selected host', async () => {
  const client = new HerdrClient();
  const runtime = nativeRuntime();
  await client.connect(profile);
  const pane = { pane_id: 'native-pane', terminal_id: 'native-terminal' };
  runtime.requestHerdrApi.mockResolvedValue({ type: 'workspace_created', root_pane: pane });
  const { openPane, refresh } = setupLaunch(client, pane);
  await act(async () => { await lifecycle.createWorkspace(profile.id, '/docs', 'shell'); });
  expect(refresh).not.toHaveBeenCalled();
  expect(openPane).toHaveBeenCalledWith(profile.id, pane);
});

test('folder launch refreshes a lagging shell once before selecting the replacement agent', async () => {
  const client = new HerdrClient();
  const runtime = nativeRuntime();
  await client.connect(profile);
  const pane = { pane_id: 'created', terminal_id: 'pi' };
  runtime.requestHerdrApi
    .mockResolvedValueOnce({ type: 'workspace_created', root_pane: { ...pane, terminal_id: 'shell' } })
    .mockResolvedValueOnce({ type: 'agent_started' })
    .mockResolvedValueOnce({ type: 'pane_info', pane });
  const { project, openPane, refresh, accept, options, session, claim } = setupLaunch(client, pane);
  project('shell');
  session.terminalRoutes = { created: {
    logicalId: 'new', ticket: 'proof', eligible: true, selected: true, attached: false, forwarded: false,
  } };
  await act(async () => { await lifecycle.createWorkspace(profile.id, '/docs', 'pi'); });
  expect(runtime.requestHerdrApi.mock.calls.map(([request]) => request.method))
    .toEqual(['workspace.create', 'agent.start', 'pane.get']);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(accept).toHaveBeenCalledTimes(1);
  expect(claim).toHaveBeenCalledWith(profile.id, 'created', 'proof');
  expect(openPane).not.toHaveBeenCalled();
  expect(options.select).toHaveBeenCalledWith(profile.id);
});

test('denied admission cannot navigate to the previously active terminal', async () => {
  const client = new HerdrClient();
  const runtime = nativeRuntime();
  await client.connect(profile);
  const pane = { pane_id: 'created', terminal_id: 'new' };
  runtime.requestHerdrApi.mockResolvedValue({ type: 'workspace_created', root_pane: pane });
  const { openPane, session, options } = setupLaunch(client, pane);
  session.terminalRail.activeTerminalId = 't1';
  openPane.mockImplementation(() => {});
  await act(async () => {
    await expect(lifecycle.createWorkspace(profile.id, '/docs', 'shell')).rejects.toThrow('app.hostSessionUnavailable');
  });
  expect(openPane).toHaveBeenCalledTimes(1);
  expect(options.navigation.selectPane).not.toHaveBeenCalled();
  expect(options.select).not.toHaveBeenCalled();
});

test('a still stale tab after refresh is never opened or created again', async () => {
  const client = new HerdrClient();
  const runtime = nativeRuntime();
  const root = { pane_id: 'created', terminal_id: 'new' };
  const createTabWithLaunch = jest.fn().mockResolvedValue({ root_pane: root });
  Object.assign(runtime, { createTabWithLaunch });
  await client.connect(profile);
  const { openPane, project, refresh, options } = setupLaunch(client, root);
  refresh.mockResolvedValue(project('shell'));
  await act(async () => {
    await expect(lifecycle.addPane(profile.id, 'ws', 'pi')).rejects.toThrow('app.hostSessionUnavailable');
  });
  expect(createTabWithLaunch).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(openPane).not.toHaveBeenCalled();
  expect(options.select).not.toHaveBeenCalled();
});

test('detaching during preference restoration does not publish or save a stale runtime', async () => {
  let finishLoad!: (value: null) => void;
  jest.mocked(appStorage.getItem).mockReturnValue(
    new Promise(resolve => {
      finishLoad = resolve;
    }),
  );
  const client = new HerdrClient();
  const runtime = nativeRuntime();
  await client.connect(profile);
  const update = setup(client);
  await act(async () => {
    await Promise.resolve();
  });

  client.detach();
  await act(async () => {
    finishLoad(null);
  });
  expect(update.options.commitAppCore).not.toHaveBeenCalled();
  expect(runtime.agentPreferencesJson).not.toHaveBeenCalled();
  expect(appStorage.setItem).not.toHaveBeenCalled();
  expect(recordOperationalDiagnostic).not.toHaveBeenCalledWith(
    'error',
    'Application',
    'background-operation-failed',
    expect.objectContaining({ context: 'agent-preferences-restore' }),
  );
});

test('Copy forwards the optional name to the native runtime and opens the created pane', async () => {
  const client = new HerdrClient();
  const runtime = nativeRuntime();
  const copyAgent = jest.fn().mockResolvedValue({
    tab: { tab_id: 'copy-tab' },
    root_pane: { pane_id: 'copy-pane', terminal_id: 'copy-terminal' },
  });
  Object.assign(runtime, { copyAgent });
  await client.connect(profile);
  const { openPane } = setupLaunch(client, { pane_id: 'copy-pane', terminal_id: 'copy-terminal' });
  await act(async () => {
    await lifecycle.copyAgent(profile.id, 'terminal', 'My copy');
  });
  expect(copyAgent).toHaveBeenCalledWith('terminal', 'My copy');
  expect(openPane).toHaveBeenCalledWith(profile.id, {
    pane_id: 'copy-pane',
    terminal_id: 'copy-terminal',
  });
  expect(appStorage.setItem).toHaveBeenCalledWith(
    'whip.agent.preferences.v1.host',
    '{"agents":[]}',
  );
});

test('space actions target the Herdr identity and open exactly the new root pane', async () => {
  const client = new HerdrClient();
  const runtime = nativeRuntime();
  const root = { pane_id: 'added', terminal_id: 'terminal-2', workspace_id: 'ws-2' };
  const createTabWithLaunch = jest.fn().mockResolvedValue({ root_pane: root });
  const renameWorkspace = jest.fn().mockResolvedValue(undefined);
  Object.assign(runtime, { createTabWithLaunch, renameWorkspace });
  await client.connect(profile);
  const { openPane, options } = setupLaunch(client, root);
  await act(async () => {
    await lifecycle.renameSpace(profile.id, 'ws-2', '  Release  ');
    await lifecycle.addPane(profile.id, 'ws-2', 'shell');
  });
  expect(renameWorkspace).toHaveBeenCalledWith('ws-2', 'Release');
  expect(createTabWithLaunch).toHaveBeenCalledWith('ws-2', '', { type: 'shell' });
  expect(runtime.requestHerdrApi).not.toHaveBeenCalled();
  expect(openPane).toHaveBeenCalledTimes(1);
  expect(openPane).toHaveBeenCalledWith(profile.id, root);
  expect(options.select).toHaveBeenCalledWith(profile.id);
});

test('closing a space uses one workspace request and publishes only after success', async () => {
  const client = new HerdrClient();
  const runtime = nativeRuntime();
  const failure = new Error('workspace busy');
  const closeWorkspace = jest.fn().mockRejectedValueOnce(failure).mockResolvedValue(undefined);
  Object.assign(runtime, { closeWorkspace });
  await client.connect(profile);
  const update = setup(client);
  await update();
  const publish = jest.mocked(update.options.commitAppCore);
  publish.mockClear();

  await expect(lifecycle.closeSpace('missing', 'ws-2')).rejects.toThrow('app.hostSessionUnavailable');
  await expect(lifecycle.closeSpace(profile.id, 'ws-2')).rejects.toBe(failure);
  expect(publish).not.toHaveBeenCalled();
  expect(closeWorkspace.mock.calls).toEqual([['ws-2']]);

  await lifecycle.closeSpace(profile.id, 'ws-3');
  expect(closeWorkspace.mock.calls).toEqual([['ws-2'], ['ws-3']]);
  expect(publish).toHaveBeenCalledTimes(1);
  expect(runtime.requestHerdrApi).not.toHaveBeenCalled();
});

test('partial launch opens the surviving pane and surfaces the failure without retrying', async () => {
  const client = new HerdrClient();
  const runtime = nativeRuntime();
  const root = { pane_id: 'added', terminal_id: 'terminal-2' };
  const failure = Object.assign(new Error('agent failed'), {
    code: 'TAB_LAUNCH_FAILED', created: { root_pane: root },
  });
  const createTabWithLaunch = jest.fn().mockRejectedValue(failure);
  Object.assign(runtime, { createTabWithLaunch });
  await client.connect(profile);
  const { openPane } = setupLaunch(client, root);
  await act(async () => {
    await expect(lifecycle.addPane(profile.id, 'ws-2', 'codex')).rejects.toBe(failure);
  });
  expect(createTabWithLaunch).toHaveBeenCalledWith('ws-2', '', { type: 'agent', kind: 'codex' });
  expect(createTabWithLaunch).toHaveBeenCalledTimes(1);
  expect(openPane).toHaveBeenCalledWith(profile.id, root);
});

test('a reconnect during a tab launch cannot select a stale pane', async () => {
  const client = new HerdrClient();
  const runtime = nativeRuntime();
  const createTabWithLaunch = jest.fn(async () => {
    runtime.status = () => ({ state: 'connected', generation: 2 });
    return { root_pane: { pane_id: 'stale' } };
  });
  Object.assign(runtime, { createTabWithLaunch });
  await client.connect(profile);
  const openPane = jest.fn();
  const { options } = setup(client, openPane);
  await act(async () => {
    await expect(lifecycle.addPane(profile.id, 'ws-2', 'shell')).rejects.toThrow('app.hostSessionUnavailable');
  });
  expect(openPane).not.toHaveBeenCalled();
  expect(options.select).not.toHaveBeenCalled();
});
