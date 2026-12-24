import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { AppCoreProjection, AppSessionProjection } from 'react-native-saddle-ssh';
import { useAgentNotificationSideEffects } from '../src/hooks/useAgentNotificationSideEffects';
import { dismissAgentAlertsForPane, reconcilePresentedAgentAlerts, transitionAgentAlert, updateAgentAlertRoutes } from '../src/services/alerts';
import type { HostProfile } from '../src/types';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native', () => ({ AppState: { currentState: 'background' }, NativeModules: {} }));
jest.mock('expo-notifications', () => ({}));
jest.mock('../src/services/credentialTransactions', () => ({}));
jest.mock('../src/services/devicePreferences', () => ({ defaultDevicePreferences: {} }));
jest.mock('../src/services/networkDiagnostics', () => ({ recordNetworkDiagnostic: jest.fn() }));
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

test('only the selected route can alert, even before the new connection view renders', () => {
  const initial = projection(1, true);
  const fallback = projection(2, false);
  const sessionProfilesRef = { current: new Map([['profile-b', { name: 'Studio B', host: 'lab' } as HostProfile]]) };
  let notify!: ReturnType<typeof useAgentNotificationSideEffects>;
  function Harness({ state }: { state: AppCoreProjection }) {
    notify = useAgentNotificationSideEffects({
      state, sessionProfilesRef, alertsEnabled: true, afkMode: false,
      agentAlertLevel: 'regular', persistentAlertDurationSeconds: 30,
    });
    return null;
  }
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
