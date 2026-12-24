import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useAppNavigation, type AppNavigationController } from '../src/hooks/useAppNavigation';
import { useAgentNotificationNavigation } from '../src/hooks/useAgentNotificationSideEffects';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('expo-notifications', () => ({ DEFAULT_ACTION_IDENTIFIER: 'default' }));
jest.mock('../src/services/credentialTransactions', () => ({ credentialTransactions: { native: {} }, nativeHost: (host: unknown) => host }));
jest.mock('../src/services/alerts', () => ({}));
jest.mock('../src/services/devicePreferences', () => ({ defaultDevicePreferences: {} }));
jest.mock('../src/services/networkDiagnostics', () => ({ recordNetworkDiagnostic: jest.fn() }));
jest.mock('../src/services/performanceTrace', () => ({ beginAppPerformanceTrace: () => null, endAppPerformanceTrace: () => {} }));

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}
function response(id: string, paneId = 'pane') {
  return { actionIdentifier: 'default', notification: { request: { identifier: id,
    content: { data: { hostId: 'host', paneId } } } } };
}
let root: ReactTestRenderer;
let navigation: AppNavigationController;
function setup(viaGateway = false) {
  const panes = ['pane', 'second'].map(paneId => ({ pane_id: paneId, terminal_id: `terminal-${paneId}` }));
  const hostState = { freshness: 'fresh', syncStatus: 'synced', needsResync: false, connectionGeneration: 1,
    snapshot: { panes } };
  const session = { id: 'host', hostId: 'host', connectionStatus: 'ready', hostState, terminalRail: { terminals: [] } };
  const gateway = {
    ...session, id: 'gateway', hostId: 'gateway',
    hostState: { ...hostState, snapshot: { panes: [{ pane_id: 'lab/pane', terminal_id: 'lab/t1' }] } },
    paneRoutes: { 'lab/pane': { ownerSessionId: 'host', ownerPaneId: 'pane', selected: true } },
  };
  if (viaGateway) session.connectionStatus = 'disconnected';
  const state = { revision: 1, sessions: viaGateway ? [session, gateway] : [session] };
  const host = { id: viaGateway ? 'gateway' : 'host' };
  let connected = true;
  const native = { runtimeIncarnation: '1', hostState: () => hostState,
    status: () => ({ state: connected ? 'connected' : 'reconnecting', generation: 1n }),
    recover: jest.fn(async () => { connected = true; }) };
  const runtime = { profile: host, client: { native, activeNative: native,
    refreshHostState: jest.fn(async () => { hostState.freshness = 'fresh'; return hostState; }) },
    acceptHostState: jest.fn() };
  const runtimesRef = { current: new Map([[host.id, runtime]]) };
  const core = { prioritizeNotificationHost: jest.fn(), waitSessionInitialization: jest.fn(async () => {}),
    waitConnection: jest.fn(async () => {}), notificationRuntimeCurrent: jest.fn(() => true) };
  const connect = jest.fn(async () => { runtimesRef.current.set('host', runtime); return true; });
  const hosts = { getHosts: () => viaGateway ? [host, { id: 'host' }] : [host], closeEditor: jest.fn(), setError: jest.fn() };
  const handled = new Set<string>();
  const consume = jest.fn((id: string) => { handled.add(id); });
  const openPaneTerminal = jest.fn((id: string, _pane: unknown, _focus?: boolean) => { navigation.showTerminal(id); return true; });
  const destinations: Array<string | null> = [];
  function Harness({ tap }: { tap: ReturnType<typeof response> | null }) {
    navigation = useAppNavigation({ appReady: true, preferencesLoaded: true, preferredTab: 'herd',
      recordLastTab: () => {}, dismissTopOverlay: () => false });
    destinations.push(navigation.notificationDestination?.paneId ?? null);
    useAgentNotificationNavigation({ notifications: { response: tap, wasHandled: (id: string) => handled.has(id), consume },
      navigationReady: true, navigation, appCore: { connectionCore: core }, getState: () => state,
      hosts, connect, openPaneTerminal, runtimesRef } as unknown as Parameters<typeof useAgentNotificationNavigation>[0]);
    return null;
  }
  act(() => { root = create(<Harness tap={null} />); });
  return { state, session, gateway, hostState, native, runtime, runtimesRef, core, connect, hosts, consume, openPaneTerminal, destinations,
    reconnect: () => { connected = false; },
    tap: async (id: string, paneId = 'pane') => {
      await act(async () => { root.update(<Harness tap={response(id, paneId)} />); });
    } };
}
afterEach(() => { act(() => root?.unmount()); jest.clearAllMocks(); });

test('a tap for a disconnected host uses its live gateway without reconnecting the direct link', async () => {
  const f = setup(true);
  await f.tap('from-direct');
  expect(f.core.waitConnection).toHaveBeenCalledWith('gateway');
  expect(f.connect).not.toHaveBeenCalled();
  expect(f.openPaneTerminal).toHaveBeenCalledWith('gateway', expect.objectContaining({
    pane_id: 'lab/pane', terminal_id: 'lab/t1',
  }), true, null);
  expect(f.consume).toHaveBeenCalledWith('from-direct');
});

test('a direct connection recovered during a gateway wait takes over the pending tap', async () => {
  const f = setup(true), waiting = gate();
  f.core.waitConnection.mockReturnValueOnce(waiting.promise);
  await f.tap('recovering');
  expect(f.core.waitConnection).toHaveBeenCalledWith('gateway');
  f.session.connectionStatus = 'ready';
  f.gateway.paneRoutes['lab/pane'].selected = false;
  f.runtimesRef.current.set('host', { ...f.runtime, profile: { id: 'host' } });
  await act(async () => { waiting.release(); });
  expect(f.core.waitConnection).toHaveBeenLastCalledWith('host');
  expect(f.openPaneTerminal).toHaveBeenCalledTimes(1);
  expect(f.openPaneTerminal).toHaveBeenCalledWith('host', expect.objectContaining({ pane_id: 'pane' }), true, null);
  expect(f.consume).toHaveBeenCalledTimes(1);
});

test('a fresh tap selects only its terminal without connection or snapshot work', async () => {
  const f = setup();
  await f.tap('alert', 'pane');
  expect(f.connect).not.toHaveBeenCalled();
  expect(f.runtime.client.refreshHostState).not.toHaveBeenCalled();
  expect(f.native.recover).not.toHaveBeenCalled();
  expect(f.openPaneTerminal).toHaveBeenCalledWith('host', expect.objectContaining({ pane_id: 'pane' }), true, null);
  expect(navigation.state.tab).toBe('terminal');
  expect(navigation.notificationDestination).toBeNull();
});

test('stale state refreshes once and recovery uses the existing native runtime', async () => {
  const f = setup();
  f.hostState.freshness = 'stale';
  f.reconnect();
  await f.tap('alert');
  expect(f.connect).not.toHaveBeenCalled();
  expect(f.native.recover).toHaveBeenCalledTimes(1);
  expect(f.runtime.client.refreshHostState).toHaveBeenCalledTimes(1);
  expect(f.openPaneTerminal).toHaveBeenCalledTimes(1);
});

test('cold launch joins the target attempt and never waits for unrelated restoration', async () => {
  const f = setup();
  const initialized = gate(), target = gate();
  f.core.waitSessionInitialization.mockReturnValue(initialized.promise);
  f.core.waitConnection.mockReturnValue(target.promise);
  await f.tap('alert');
  expect(navigation.state.tab).toBe('terminal');
  expect(navigation.notificationDestination?.paneId).toBe('pane');
  expect(f.openPaneTerminal).not.toHaveBeenCalled();
  await act(async () => { initialized.release(); });
  expect(f.core.waitConnection).toHaveBeenCalledWith('host');
  await act(async () => { target.release(); });
  expect(f.connect).not.toHaveBeenCalled();
  expect(f.openPaneTerminal).toHaveBeenCalledTimes(1);
});

test('a disconnected host authenticates without activating ordinary host selection', async () => {
  const f = setup();
  f.runtimesRef.current.clear();
  await f.tap('alert');
  expect(f.connect).toHaveBeenCalledWith({ id: 'host' }, expect.objectContaining({
    loadSavedCredential: true, activateSession: false, navigate: false, reuseRuntime: false,
  }));
  expect(f.openPaneTerminal).toHaveBeenCalledTimes(1);
});

test('repeated taps coalesce, and an older pending tap cannot replace a newer target', async () => {
  const f = setup(), first = gate();
  f.core.waitSessionInitialization.mockReturnValueOnce(first.promise);
  await f.tap('first');
  await f.tap('first');
  expect(f.core.prioritizeNotificationHost).toHaveBeenCalledTimes(1);
  await f.tap('second', 'second');
  expect(f.openPaneTerminal).toHaveBeenCalledTimes(1);
  expect(f.openPaneTerminal.mock.calls[0][1]).toMatchObject({ pane_id: 'second' });
  await act(async () => { first.release(); });
  expect(f.openPaneTerminal).toHaveBeenCalledTimes(1);
  expect(f.consume).toHaveBeenCalledWith('second');
  expect(f.consume).not.toHaveBeenCalledWith('first');
});

test.each(['navigate', 'cancel'] as const)('%s cancels the pending destination before asynchronous completion', async action => {
  const f = setup(), initialized = gate();
  f.core.waitSessionInitialization.mockReturnValue(initialized.promise);
  await f.tap('alert');
  act(() => {
    if (action === 'navigate') navigation.selectTab('more');
    else navigation.showTerminal();
  });
  await act(async () => { initialized.release(); });
  expect(navigation.state.tab).toBe(action === 'navigate' ? 'more' : 'terminal');
  expect(navigation.notificationDestination).toBeNull();
  expect(f.openPaneTerminal).not.toHaveBeenCalled();
});
