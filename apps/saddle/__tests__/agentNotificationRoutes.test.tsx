import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { AppCoreProjection, AppSessionProjection } from 'react-native-saddle-ssh';
import { TerminalAlertHistory } from '../src/services/terminalAlertHistory';
import { useAgentNotificationSideEffects } from '../src/hooks/useAgentNotificationSideEffects';
import { dismissAgentAlertsForPane, reconcilePresentedAgentAlerts, transitionAgentAlert, updateAgentAlertRoutes } from '../src/services/alerts';
import type { HostProfile } from '../src/types';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native', () => ({ AppState: { currentState: 'background' }, NativeModules: {} }));
jest.mock('expo-notifications', () => ({}));
jest.mock('../src/services/credentialTransactions', () => ({}));
jest.mock('../src/services/devicePreferences', () => ({ defaultDevicePreferences: {} }));
jest.mock('../src/services/networkDiagnostics', () => ({ recordNetworkDiagnostic: jest.fn() }));
jest.mock('../src/services/appStorage', () => {
  let stored: string | null = null;
  return { appStorage: { getItem: async () => stored, setItem: async (_: string, value: string) => { stored = value; } } };
});
jest.mock('../src/services/alerts', () => ({
  dismissAgentAlertsForPane: jest.fn(async () => {}),
  isCoreAgentSeen: (agent: { state_labels?: Record<string, string> }) => agent.state_labels?.['herdr.seen'] === '1',
  reconcilePresentedAgentAlerts: jest.fn(async () => {}),
  transitionAgentAlert: jest.fn(async () => {}),
  updateAgentAlertRoutes: jest.fn(),
}));

const route = { ownerSessionId: 'b', ownerPaneId: 'p1' };
const agent = (pane_id: string, terminal_id: string) => ({
  pane_id, terminal_id, agent_status: 'blocked' as const,
  tab_id: 'tab', workspace_id: 'space', focused: false, revision: 1,
});
function projection(revision: number, direct: boolean): AppCoreProjection {
  const session = (id: string, agents: ReturnType<typeof agent>[], paneRoutes: AppSessionProjection['paneRoutes']): AppSessionProjection => ({
    id, hostId: id === 'b' ? 'profile-b' : id, connectionStatus: 'ready', paneRoutes,
    reconnectAttempt: 0, selection: {}, terminalRail: { terminals: [], resumeBlob: '' }, agentControls: [],
    hostState: {
      revision, connectionGeneration: 1, syncGeneration: 1, needsResync: false, focus: {},
      freshness: 'fresh', syncStatus: 'synced',
      snapshot: { version: '1', protocol: 1, agents, tabs: [], workspaces: [], panes: [], layouts: [] },
    },
  });
  return { revision, sessions: [
    session('a', [agent('remote', 'lab/t1'), agent('p1', 't1')], { remote: { ...route, selected: !direct } }),
    session('b', [agent('p1', 't1')], direct ? undefined : { p1: { ...route, selected: false } }),
  ] };
}

function notificationHarness(sessionProfilesRef: { current: Map<string, HostProfile> }) {
  let notify!: ReturnType<typeof useAgentNotificationSideEffects>;
  function Harness({ state }: { state: AppCoreProjection }) {
    notify = useAgentNotificationSideEffects({
      state, sessionProfilesRef, alertsEnabled: true, afkMode: false,
      agentAlertLevel: 'regular', persistentAlertDurationSeconds: 30,
    });
    return null;
  }
  return { Harness, event: (change: Parameters<typeof notify>[0]) => notify(change) };
}

test('only the selected route can alert, even before the new connection view renders', () => {
  const initial = projection(1, true);
  const fallback = projection(2, false);
  const sessionProfilesRef = { current: new Map([['profile-b', { name: 'Studio B', host: 'lab' } as HostProfile]]) };
  const { Harness, event: notify } = notificationHarness(sessionProfilesRef);
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(<Harness state={initial} />); });
  const event = (view: AppCoreProjection, sessionId: string, paneId: string, fresh = true) => notify({
    view, sessionId, hostName: sessionId.toUpperCase(), fresh,
    transitions: [{ paneId, previous: 'working', current: 'blocked', revision: 1 }],
  });

  event(initial, 'a', 'remote');
  expect(reconcilePresentedAgentAlerts).toHaveBeenCalledWith('a', [agent('p1', 't1')]);
  initial.sessions[1].hostState!.snapshot!.agents[0].state_labels = { 'hc.turn': '7' };
  event(initial, 'b', 'p1');
  event(initial, 'a', 'p1');
  expect(jest.mocked(transitionAgentAlert).mock.calls.map(call => call[2])).toEqual([
    { hostId: 'b', paneId: 'p1' }, { hostId: 'a', paneId: 'p1' },
  ]);

  event(fallback, 'b', 'p1');
  event(fallback, 'a', 'remote', false);
  event(initial, 'b', 'p1');
  expect(transitionAgentAlert).toHaveBeenCalledTimes(2);
  const forwarded = fallback.sessions[0].hostState!.snapshot!.agents[0];
  forwarded.state_labels = { 'hc.turn': '7' };
  event(fallback, 'a', 'remote');
  expect(transitionAgentAlert).toHaveBeenCalledTimes(2);
  forwarded.state_labels = { 'hc.turn': '8' };
  event(fallback, 'a', 'remote');
  expect(transitionAgentAlert).toHaveBeenLastCalledWith(
    forwarded, 'blocked', { hostId: 'a', paneId: 'remote' },
    expect.objectContaining({ enabled: true, hostName: 'Studio B' }),
  );
  const restored = projection(3, true);
  act(() => renderer.update(<Harness state={restored} />));
  expect(updateAgentAlertRoutes).toHaveBeenLastCalledWith(restored.sessions);
  const late = projection(3, false);
  const remote = late.sessions[0].hostState!.snapshot!.agents[0];
  remote.state_labels = { 'hc.turn': '1', 'herdr.seen': '1' };
  event(late, 'a', 'remote');
  expect(updateAgentAlertRoutes).toHaveBeenLastCalledWith(late.sessions);
  expect(dismissAgentAlertsForPane).toHaveBeenCalledWith('a', 'remote');
  expect(transitionAgentAlert).toHaveBeenLastCalledWith(
    remote, 'idle', { hostId: 'a', paneId: 'remote' }, expect.objectContaining({ enabled: false }),
  );
  remote.agent_status = 'working';
  event(late, 'a', 'remote');
  late.sessions[0].connectionStatus = 'reconnecting';
  remote.agent_status = 'blocked';
  event(late, 'a', 'remote');
  expect(transitionAgentAlert).toHaveBeenCalledTimes(4);
  act(() => renderer.unmount());
});

test('a hidden transition hands off once, survives route flapping and restart, and a second prompt in the turn alerts', async () => {
  jest.clearAllMocks();
  const sessionProfilesRef = { current: new Map<string, HostProfile>() };
  const { Harness, event: notify } = notificationHarness(sessionProfilesRef);
  const view = (revision: number, direct: boolean, status: 'blocked' | 'working' | 'done') => {
    const state = projection(revision, direct);
    for (const session of state.sessions) {
      const forwarded = session.id === 'a';
      const row = session.hostState!.snapshot!.agents[0];
      row.state_labels = { 'hc.turn': '7' };
      row.agent_status = status;
      session.terminalRoutes = { [row.pane_id]: {
        logicalId: 'core:one', eligible: true, forwarded, ticket: session.id,
        // Stream selection may differ from notification selection.
        attached: forwarded, selected: forwarded,
      } };
    }
    return state;
  };
  let renderer!: ReactTestRenderer;
  const update = async (state: AppCoreProjection) => act(async () => renderer.update(<Harness state={state} />));
  const start = view(1, true, 'working');
  start.sessions[0].hostState!.snapshot!.agents[0].agent_status = 'blocked';
  await act(async () => { renderer = create(<Harness state={start} />); });
  notify({ view: start, fresh: true, sessionId: 'a', hostName: 'A',
    transitions: [{ paneId: 'remote', previous: 'working', current: 'blocked', revision: 1 }] });
  expect(transitionAgentAlert).not.toHaveBeenCalled();

  await update(view(2, false, 'blocked'));
  expect(transitionAgentAlert).toHaveBeenCalledWith(
    expect.anything(), 'blocked', { hostId: 'a', paneId: 'remote' }, expect.objectContaining({ enabled: true }),
  );
  await update(view(3, true, 'blocked'));
  await update(view(4, false, 'blocked'));
  expect(transitionAgentAlert).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());
  await act(async () => { renderer = create(<Harness state={view(5, true, 'blocked')} />); });
  expect(transitionAgentAlert).toHaveBeenCalledTimes(1);
  await update(view(6, true, 'working'));
  const prompted = view(7, true, 'blocked');
  notify({ view: prompted, fresh: true, sessionId: 'b', hostName: 'B',
    transitions: [{ paneId: 'p1', previous: 'working', current: 'blocked', revision: 7 }] });
  expect(transitionAgentAlert).toHaveBeenCalledTimes(2);
  await update(view(8, false, 'done'));
  expect(transitionAgentAlert).toHaveBeenCalledTimes(2);
  act(() => renderer.unmount());
});

test('a quiet projection or outstanding history read cannot consume a live completion edge', async () => {
  jest.clearAllMocks();
  const { Harness, event } = notificationHarness({ current: new Map() });
  const completed = (revision: number) => {
    const view = projection(revision, true);
    const direct = view.sessions[1];
    direct.terminalRoutes = { p1: {
      logicalId: `core:completion-${revision}`, eligible: true, forwarded: false, attached: false,
      selected: true, ticket: 'proof',
    } };
    direct.hostState!.snapshot!.agents[0].agent_status = 'done';
    return view;
  };
  const notifyDone = (view: AppCoreProjection) => event({
    view, sessionId: 'b', hostName: 'B', fresh: true,
    transitions: [{ paneId: 'p1', previous: 'working', current: 'done', revision: view.revision }],
  });
  let renderer!: ReactTestRenderer;
  const first = completed(1);
  act(() => { renderer = create(<Harness state={first} />); });
  notifyDone(first);
  await act(async () => { await Promise.resolve(); });
  expect(transitionAgentAlert).toHaveBeenCalledTimes(1);
  const later = completed(2);
  event({ view: later, sessionId: 'a', hostName: 'A', fresh: true, transitions: [] });
  expect(transitionAgentAlert).toHaveBeenCalledTimes(1);
  notifyDone(later);
  notifyDone(later);
  expect(transitionAgentAlert).toHaveBeenCalledTimes(2);
  act(() => renderer.unmount());
});

test('a failed alert can retry after restart but cannot erase a newer successful prompt', async () => {
  const history = new TerminalAlertHistory();
  const row = agent('p1', 't1');
  const failure = new Error('schedule failed');
  const key = 'core:failed';
  expect(history.observe(key, 'a', row, true)).toBe(true);
  await expect(history.trackSchedule(key, Promise.reject(failure))).rejects.toBe(failure);
  const restarted = new TerminalAlertHistory();
  await restarted.load();
  expect(restarted.observe(key, 'b', row, false)).toBe(true);

  let reject!: (error: Error) => void;
  const old = restarted.trackSchedule(key, new Promise<void>((_, fail) => { reject = fail; }));
  restarted.observe(key, 'b', { ...row, agent_status: 'working' }, true);
  expect(restarted.observe(key, 'b', row, true)).toBe(true);
  reject(failure);
  await expect(old).rejects.toBe(failure);
  const latest = new TerminalAlertHistory();
  await latest.load();
  expect(latest.observe(key, 'a', row, false)).toBe(false);
});
