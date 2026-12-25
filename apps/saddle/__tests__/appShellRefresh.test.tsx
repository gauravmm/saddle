import type { ComponentProps } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Platform } from 'react-native';

import { AppShell } from '../src/components/AppShell';
import { LiveSessionView } from '../src/components/LiveSessionView';
import { useAppNavigation, type AppNavigationController } from '../src/hooks/useAppNavigation';
import { alertAgent } from '../src/services/alerts';
import { startBackgroundMonitoring, stopBackgroundMonitoring } from '../src/services/backgroundMonitoring';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('react-native', () => ({
  View: 'View',
  useWindowDimensions: () => mockWindow,
  ActivityIndicator: 'ActivityIndicator',
  Pressable: 'Pressable',
  NativeModules: {},
  Platform: { OS: 'android' },
  StyleSheet: { create: (styles: unknown) => styles },
  BackHandler: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}));
jest.mock('react-native-saddle-ssh', () =>
  require('./mockSaddleSsh').createMockWhipSshModule(),
);
jest.mock('expo-blur', () => ({ BlurTargetView: 'BlurTargetView' }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: 'SafeAreaView',
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('../src/theme', () => ({
  useTheme: () => ({ colors: {}, isDark: false }),
}));
jest.mock('../src/services/alerts', () => ({
  dismissAgentAlertsForTab: jest.fn(),
  alertAgent: jest.fn(),
  testNotificationPresented: jest.fn(async () => true),
  transitionAgentAlert: jest.fn(),
}));
jest.mock('../src/services/backgroundMonitoring', () => ({
  startBackgroundMonitoring: jest.fn(),
  stopBackgroundMonitoring: jest.fn(),
}));
jest.mock('../src/services/backgroundOperations', () => ({
  reportBackgroundFailure: jest.fn(),
  ignoreExpectedCancellation: jest.fn(),
}));
jest.mock('../src/components/app-ui', () => ({
  AgentStatusAnimationProvider: 'AnimationProvider',
}));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('../src/components/AppBackground', () => ({
  AppBackground: 'AppBackground',
}));
jest.mock('../src/components/AppOverlays', () => ({
  AppOverlays: 'AppOverlays',
}));
jest.mock('../src/components/ConnectRequiredScreen', () => ({
  ConnectRequiredScreen: 'ConnectRequiredScreen',
}));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('../src/components/GlassSurface', () => ({
  GlassProvider: 'GlassProvider',
}));
jest.mock('../src/components/HerdScreen', () => ({ HerdScreen: 'HerdScreen' }));
jest.mock('../src/components/MoreScreen', () => ({ MoreScreen: 'MoreScreen' }));
jest.mock('../src/components/AppPlatformBindings', () => ({
  StableStatusBar: 'StatusBar',
  TerminalKeepAwake: 'KeepAwake',
  TerminalVolumeKeyBinding: 'VolumeKeys',
}));
jest.mock('../src/browser/BrowserSurface', () => ({
  BrowserSurface: 'BrowserSurface',
}));
jest.mock('../src/browser/registry', () => ({
  connectedBrowserRuntimes: () => [],
}));
jest.mock('../src/components/LiveSessionView', () => ({
  LiveSessionView: () => {
    return null;
  },
}));

jest.mock('react-native-keyboard-controller', () => ({ useKeyboardState: () => 0 }));
const mockWindow = { width: 351, height: 805 };

type Props = ComponentProps<typeof AppShell>;

function setup() {
  const pane = {
    pane_id: 'pane-1',
    terminal_id: 'terminal-1',
    agent: 'codex',
  };
  const snapshot = { panes: [pane], agents: [], workspaces: [], tabs: [], layouts: [], server: { running: true } };
  const native = {};
  let finishRefresh!: (value: typeof snapshot) => void;
  const client = {
    native,
    activeNative: native,
    snapshot: jest.fn(
      () =>
        new Promise<typeof snapshot>(resolve => {
          finishRefresh = resolve;
        }),
    ),
  };
  const session = { id: 'host-1', connectionStatus: 'ready', snapshot };
  const props = {
    preferences: { value: { terminal: {} } },
    entitlements: {},
    hosts: {
      hosts: [],
      editorProfile: null,
      newHostOpen: false,
      unlockedGlobalKeys: null,
      knownHostsOpen: false,
    },
    sessions: {
      state: { revision: 1, sessions: [session] },
      connectingHostIds: new Set<string>(),
      herdView: () => ({ agents: [] }),
      getClient: () => client,
      activeSession: session,
      activeClient: client,
      presentationSessions: [session],
    },
    navigation: {
      state: { tab: 'terminal' },
      mountedTabs: new Set(['terminal']),
      licensesOpen: false,
    },
    remoteFiles: {},
    security: {},
    terminals: {
      get: () => ({ activeTerminalId: pane.terminal_id, sessions: [] }),
    },
    telemetry: { get: () => ({ latencyWarning: { active: false } }) },
    history: {},
  } as unknown as Props;
  return {
    props,
    client,
    native,
    snapshot,
    finishRefresh: () => finishRefresh(snapshot),
  };
}

test.each([undefined, 'Host unavailable'])('notification transition keeps the current terminal usable (error: %s)', error => {
  const { props } = setup();
  const showTerminal = jest.fn();
  let renderer!: ReactTestRenderer;
  try {
    act(() => { renderer = create(<AppShell {...props} />); });
    const terminal = renderer.root.findByType(LiveSessionView);
    const session = terminal.props.session;
    act(() => {
      renderer.update(<AppShell {...props} navigation={{ ...props.navigation, showTerminal,
        notificationDestination: { notificationId: 'alert', hostId: 'other-host', paneId: 'other-pane', error },
      }} />);
    });
    expect(renderer.root.findByType(LiveSessionView)).toBe(terminal);
    expect(terminal.props.session).toBe(session);
    expect(terminal.props.visible).toBe(true);
    expect(terminal.props.attentionVisible).toBe(true);
    expect(renderer.root.findAllByType('ActivityIndicator' as never)).toHaveLength(error ? 0 : 1);
    const banner = renderer.root.findByProps({ accessibilityLiveRegion: 'polite' });
    expect(banner.findAll(node => node.props.children === (error ?? 'terminal.opening')).length).toBeGreaterThan(0);
    act(() => { renderer.root.findByProps({ accessibilityRole: 'button' }).props.onPress(); });
    expect(showTerminal).toHaveBeenCalledTimes(1);
    act(() => { renderer.update(<AppShell {...props} />); });
    expect(renderer.root.findAllByProps({ accessibilityLiveRegion: 'polite' })).toHaveLength(0);
    expect(renderer.root.findByType(LiveSessionView)).toBe(terminal);
  } finally { act(() => renderer?.unmount()); }
});


test('offers only the verified alternate for the failed terminal and ignores a retired reopen action', () => {
  const { props } = setup();
  const source = props.sessions.activeSession!;
  const failed = { logicalId: 'B/t1/created', attached: true, forwarded: false, eligible: false, selected: false, ticket: 'old' };
  const direct = { ...source, terminalRoutes: { 'pane-1': failed } };
  const gateway = {
    ...source, id: 'host-2', host: { ...source.host, name: 'Gateway' },
    terminalRoutes: { 'pane-1': { ...failed, attached: false, forwarded: true, eligible: true, selected: true, ticket: 'new' } },
  };
  const openPaneTerminal = jest.fn();
  const current = { ...props.sessions.state, sessions: [direct, gateway] };
  props.sessions = {
    ...props.sessions, state: current, getState: () => current, openPaneTerminal,
    activeSession: direct, presentationSessions: current.sessions,
  };
  props.terminals.get = () => ({
    activeTerminalId: 'terminal-1',
    sessions: [{ paneId: 'pane-1', terminalId: 'terminal-1', title: 'Agent', status: 'disconnected', reconnectAttempt: 1 }],
  });
  let renderer!: ReactTestRenderer;
  try {
    act(() => { renderer = create(<AppShell {...props} />); });
    const reopen = renderer.root.findByType(LiveSessionView).props.reopen;
    expect(reopen?.via).toBe('Gateway');
    reopen!.open();
    expect(openPaneTerminal).toHaveBeenCalledWith(gateway.id, gateway.snapshot.panes[0]);
    gateway.terminalRoutes['pane-1'] = { ...gateway.terminalRoutes['pane-1'], ticket: 'another generation' };
    reopen!.open();
    expect(openPaneTerminal).toHaveBeenCalledTimes(1);
    gateway.terminalRoutes['pane-1'] = { ...gateway.terminalRoutes['pane-1'], logicalId: 'B/t1/recreated' };
    act(() => renderer.update(<AppShell {...props} />));
    expect(renderer.root.findByType(LiveSessionView).props.reopen).toBeUndefined();
  } finally { act(() => renderer?.unmount()); }
});

test('tab switches reuse Herd presentation until native session data changes', () => {
  const { props: initial } = setup();
  const session = {
    ...initial.sessions.activeSession!, host: { name: 'Host', host: 'host', username: 'user' },
    snapshot: { ...initial.sessions.activeSession!.snapshot, workspaces: [], tabs: [] },
  };
  const herdView = jest.fn(() => ({ hosts: [], agents: [] }));
  let props = {
    ...initial,
    sessions: { ...initial.sessions, activeSession: session, presentationSessions: [session], herdView },
    navigation: { ...initial.navigation, state: { ...initial.navigation.state, tab: 'herd' }, mountedTabs: new Set(['herd']) },
  } as unknown as Props;
  let renderer!: ReactTestRenderer;
  const herd = () => renderer.root.findByType('HerdScreen' as never).props;
  try {
    act(() => { renderer = create(<AppShell {...props} />); });
    const first = herd();
    const calls = herdView.mock.calls.length;
    props = { ...props, navigation: { ...props.navigation, state: { ...props.navigation.state, tab: 'more' } } };
    act(() => { renderer.update(<AppShell {...props} />); });
    expect(herd().agents).toBe(first.agents);
    expect(herd().queues).toBe(first.queues);
    expect(herdView).toHaveBeenCalledTimes(calls);
    props = { ...props, sessions: { ...props.sessions, state: { ...props.sessions.state, revision: props.sessions.state.revision + 1 } } };
    act(() => { renderer.update(<AppShell {...props} />); });
    expect(herd().agents).toBe(first.agents);
    props = { ...props, navigation: { ...props.navigation, state: { ...props.navigation.state, tab: 'herd' } } };
    act(() => { renderer.update(<AppShell {...props} />); });
    expect(herd().agents).not.toBe(first.agents);
    expect(herdView.mock.calls.length).toBeGreaterThan(calls);
  } finally { act(() => { renderer.unmount(); }); }
});

function settingsProps(): Props {
  const { props: initial } = setup();
  return {
    ...initial,
    sessions: { ...initial.sessions, restoreComplete: true },
    hosts: {
      ...initial.hosts,
      globalSshKeys: [],
      knownHosts: [],
      knownHostsState: { status: 'loaded', hosts: [] },
    },
    preferences: {
      ...initial.preferences,
      value: {
        ...initial.preferences.value,
        alertsEnabled: true,
        agentAlertLevel: 'regular',
        persistentAlertDurationSeconds: 45,
      },
    },
    navigation: {
      ...initial.navigation,
      state: { ...initial.navigation.state, tab: 'more' },
      mountedTabs: new Set(['more']),
    },
  };
}

test('monitoring requires granted notification access and a user action, while stop remains available', async () => {
  const props = settingsProps();
  let renderer!: ReactTestRenderer;
  const settings = () => renderer.root.findByType('MoreScreen' as never).props;
  try {
    act(() => { renderer = create(<AppShell {...props} />); });
    expect(settings().backgroundMonitoringAvailable).toBe(false);
    await act(async () => settings().onBackgroundMonitoringChange(true));
    act(() => renderer.update(<AppShell {...props} notificationsAllowed />));
    expect(settings().backgroundMonitoringAvailable).toBe(true);
    expect(startBackgroundMonitoring).not.toHaveBeenCalled();
    await act(async () => settings().onBackgroundMonitoringChange(true));
    expect(startBackgroundMonitoring).toHaveBeenCalledTimes(1);
    act(() => renderer.update(<AppShell {...props} notificationsAllowed={false} />));
    expect(settings().backgroundMonitoringAvailable).toBe(false);
    await act(async () => settings().onBackgroundMonitoringChange(false));
    expect(stopBackgroundMonitoring).toHaveBeenCalledTimes(1);
  } finally {
    act(() => renderer?.unmount());
  }
});

test('an iOS test notification uses the selected regular alert level', () => {
  const platform = Platform.OS;
  Platform.OS = 'ios';
  jest.mocked(alertAgent).mockResolvedValueOnce(undefined);
  const props = settingsProps();
  let renderer!: ReactTestRenderer;
  try {
    act(() => { renderer = create(<AppShell {...props} />); });
    const settings = renderer.root.findByType('MoreScreen' as never);
    act(() => { settings.props.onTestAgentNotification(); });
    expect(alertAgent).toHaveBeenCalledWith(
      expect.objectContaining({ agent_status: 'done' }),
      false,
      expect.objectContaining({ paneId: expect.stringMatching(/^whip-alert-test-\d+$/) }),
      'settings.testAgentNotificationTab',
      'regular',
      45_000,
    );
  } finally {
    act(() => renderer?.unmount());
    Platform.OS = platform;
  }
});

test('returning from a shell reuses the unfiltered Herd view and joins terminal status once', async () => {
  const { props: initial } = setup();
  const session = {
    ...initial.sessions.activeSession!,
    host: { name: 'Host', host: 'host', username: 'user' },
    snapshot: { ...initial.sessions.activeSession!.snapshot, workspaces: [], tabs: [], panes: [] },
  };
  const agents = ['terminal-1', 'terminal-2'].map(terminalId => ({
    hostId: session.id,
    agent: { pane_id: 'pane-' + terminalId, terminal_id: terminalId, agent_status: 'idle' },
  }));
  const herdView = jest.fn(() => ({
    hosts: [{ id: session.id, tabs: [], workspaces: [] }], agents,
  }));
  const get = jest.fn((_hostId: string, view?: Props['sessions']['state']) => {
    if (!view) throw new Error('Rendering must use the committed terminal state');
    return { activeTerminalId: 'terminal-1', sessions: [
      { terminalId: 'terminal-1', status: 'connected' },
      { terminalId: 'terminal-2', status: 'error' },
    ] };
  });
  let props = { ...initial,
    sessions: { ...initial.sessions, activeSession: session, presentationSessions: [session], herdView },
    terminals: { ...initial.terminals, get },
  } as unknown as Props;
  let navigation!: AppNavigationController;
  function Harness() {
    navigation = useAppNavigation({ appReady: true, preferencesLoaded: true, preferredTab: 'herd',
      recordLastTab: jest.fn(), dismissTopOverlay: () => false });
    return <AppShell {...props} navigation={navigation} />;
  }
  let renderer!: ReactTestRenderer;
  const herd = () => renderer.root.findByType('HerdScreen' as never).props;
  try {
    act(() => { renderer = create(<Harness />); });
    act(() => navigation.showHerd());
    expect(herd().agents.map((item: { terminalStatus: string }) => item.terminalStatus))
      .toEqual(['connected', 'error']);
    act(() => navigation.showTerminal(session.id));
    const preparedAgents = herd().agents;
    herdView.mockClear();
    get.mockClear();
    act(() => navigation.showHerd());
    expect(herd().agents).toBe(preparedAgents);
    expect(herdView).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();

    // The shell we left cannot restrict the feed to one host or workspace.
    expect(herd().agents).toHaveLength(2);

    act(() => navigation.showTerminal(session.id));
    props = { ...props, sessions: { ...props.sessions,
      state: { ...props.sessions.state, revision: props.sessions.state.revision + 1 },
    } };
    act(() => { renderer.update(<Harness />); });
    herdView.mockClear();
    act(() => navigation.showHerd());
    expect(herdView).not.toHaveBeenCalled();
    await act(async () => {
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });
    expect(herdView).toHaveBeenCalledTimes(1);
    expect(herdView).toHaveBeenLastCalledWith(expect.any(Array));
    expect(herd().agents).not.toBe(preparedAgents);
  } finally { act(() => renderer?.unmount()); }
});

test.each([
  ['android', true, ['left', 'right']],
  ['android', false, ['top', 'left', 'right']],
  ['ios', true, ['top', 'left', 'right']],
  ['ios', false, ['top', 'left', 'right']],
] as const)('%s respects full screen %s across app and terminal screens', (platform, fullscreen, edges) => {
  const { props } = setup();
  Platform.OS = platform;
  props.navigation.state.tab = 'hosts';
  props.preferences.value.fullscreenApp = fullscreen;
  props.preferences.value.terminal.fullscreen = fullscreen;
  let renderer!: ReactTestRenderer;
  try {
    act(() => { renderer = create(<AppShell {...props} />); });
    for (const tab of ['hosts', 'more', 'terminal'] as const) {
      props.navigation.state.tab = tab;
      act(() => { renderer.update(<AppShell {...props} />); });
      const safeArea = renderer.root.find(node => (node.type as unknown) === 'SafeAreaView');
      const statusBar = renderer.root.find(node => (node.type as unknown) === 'StatusBar');
      expect(safeArea.props.edges).toEqual(edges);
      expect(statusBar.props.hidden).toBe(fullscreen);
    }
  } finally {
    act(() => renderer?.unmount());
    Platform.OS = 'android';
  }
});


test('Herd uses the latest host event or sync and refreshes each machine according to its connection', async () => {
  const { props: initial } = setup();
  const presentationSessions = ['ready', 'disconnected', 'reconnecting'].map((connectionStatus, i) => ({
    ...initial.sessions.activeSession!,
    id: `session-${i}`, connectionStatus,
    snapshot: { panes: i === 0 ? [{ pane_id: 'p1', terminal_id: 't1', tab_id: 'tab', workspace_id: 'space' }] : [] },
    host: { id: `profile-${i}`, name: 'Host', host: 'host', username: 'user' },
    hostState: { lastEventAtMs: 100 + i, lastSyncedAtMs: 101 },
  }));
  const refresh = jest.fn();
  const connectSavedHost = jest.fn();
  const herdView = () => ({
    hosts: presentationSessions.map(session => ({
      id: session.id, connected: session.connectionStatus === 'ready',
      agents: [], workspaces: [], tabs: [{ tab_id: 'tab', label: 'Shell' }],
    })),
    agents: [],
  });
  const props = {
    ...initial,
    sessions: { ...initial.sessions, presentationSessions, herdView, refresh, connectSavedHost },
    navigation: { ...initial.navigation, state: { ...initial.navigation.state, tab: 'herd' }, mountedTabs: new Set(['herd']) },
  } as unknown as Props;
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(<AppShell {...props} />); });
  try {
    const herd = renderer.root.findByType('HerdScreen' as never).props;
    expect(herd.agents).toMatchObject([{ hostId: 'session-0', tabLabel: 'Shell', agent: { pane_id: 'p1' } }]);
    expect(herd.queues).toMatchObject([
      { connected: true, lastActivityMs: 101 },
      { connected: false, lastActivityMs: 101, profileId: 'profile-1' },
      { connected: false, lastActivityMs: 102, pending: 'reconnecting' },
    ]);
    await act(async () => herd.onRefresh());
    expect(refresh.mock.calls).toEqual([['session-0']]);
    expect(connectSavedHost.mock.calls).toEqual([[presentationSessions[1].host]]);
  } finally {
    act(() => renderer.unmount());
  }
});

test('the feed keeps the owner selected as a shell changes between direct and forwarded routes', () => {
  const { props } = setup();
  const pane = { ...props.sessions.activeSession!.snapshot.panes[0], agent: undefined, pane_id: 'local', terminal_id: 'shell' };
  const forwarded = { ...pane, pane_id: 'via-lab', terminal_id: 'lab/shell' };
  const render = (direct: boolean) => {
    const owner = { ownerSessionId: 'b', ownerPaneId: 'local' };
    const sessions = [
      { id: 'a', host: { name: 'Gateway' }, snapshot: { panes: [forwarded] },
        paneRoutes: { 'via-lab': { ...owner, selected: !direct } } },
      { id: 'b', host: { name: 'Build' }, snapshot: { panes: [pane] },
        paneRoutes: direct ? undefined : { local: { ...owner, selected: false } } },
    ];
    const herdView = () => ({
      hosts: sessions.map(({ id, host }) => ({
        id, label: host.name, connected: id === 'a' || direct, tabs: [], workspaces: [],
      })),
      agents: [],
    });
    const view = {
      ...props,
      navigation: { ...props.navigation, mountedTabs: new Set(['herd', 'terminal']) },
      sessions: { ...props.sessions, activeSession: sessions[0], presentationSessions: sessions, herdView },
      terminals: { get: () => ({ activeTerminalId: 'lab/shell', sessions: [{ terminalId: 'lab/shell', paneId: 'via-lab' }] }) },
    } as unknown as Props;
    return <AppShell {...view} />;
  };
  let renderer!: ReactTestRenderer;
  const feed = () => renderer.root.findByType('HerdScreen' as never).props;
  try {
    mockWindow.width = 692;
    act(() => { renderer = create(render(true)); });
    act(() => { renderer.root.find(node => !!node.props.onLayout).props.onLayout({
      nativeEvent: { layout: { ...mockWindow, y: 0 } },
    }); });
    expect(feed().agents).toMatchObject([{ hostId: 'b', agent: pane }]);
    act(() => renderer.update(render(false)));
    expect(feed().agents).toMatchObject([{
      hostId: 'a', hostLabel: 'Build', agent: forwarded,
      route: { ownerSessionId: 'b', ownerPaneId: 'local', viaLabel: 'Gateway' },
    }]);
    expect(feed()).toMatchObject({ selectedHostId: 'b', selectedPaneId: 'local' });
    act(() => renderer.update(render(true)));
    expect(feed().agents).toMatchObject([{ hostId: 'b', agent: pane }]);
    expect(feed()).toMatchObject({ selectedHostId: 'b', selectedPaneId: 'local' });
  } finally {
    mockWindow.width = 351;
    act(() => renderer?.unmount());
  }
});

test('unfolding and toggling reuse the selected terminal and the full Spaces feed', () => {
  const { props } = setup();
  const session = props.sessions.activeSession!;
  session.host = { name: 'Studio', host: 'studio' } as typeof session.host;
  props.sessions.herdView = jest.fn(() => ({ revision: 1, hosts: [], agents: [] }));
  props.terminals.get = () => ({
    activeTerminalId: 'terminal-1',
    sessions: [{ terminalId: 'terminal-1', paneId: 'pane-1', title: 'Shell', status: 'connected', reconnectAttempt: 0 }],
  });
  props.sessions.openAgentTerminal = jest.fn();
  props.navigation.mountedTabs = new Set(['herd', 'terminal']);
  props.navigation.state.tab = 'herd';
  let renderer!: ReactTestRenderer;
  const resize = (width: number, height: number, viewportHeight = height) => {
    Object.assign(mockWindow, { width, height });
    act(() => {
      renderer.update(<AppShell {...props} />);
      renderer.root.find(node => !!node.props.onLayout).props.onLayout({
        nativeEvent: { layout: { width, height: viewportHeight, y: 0 } },
      });
    });
  };
  try {
    act(() => { renderer = create(<AppShell {...props} />); });
    const feed = renderer.root.findByType('HerdScreen' as never);
    const terminal = renderer.root.findByType(LiveSessionView);
    resize(692, 763);
    expect(feed.props.sidebarWidth).toBeUndefined();
    expect(terminal.props.visible).toBe(false);
    props.navigation.state.tab = 'terminal';
    act(() => renderer.update(<AppShell {...props} />));
    expect(feed.props).toMatchObject({
      selectedHostId: session.id, selectedPaneId: 'pane-1', sidebarWidth: 280,
    });
    resize(692, 763, 402);
    expect(terminal.props.sidebar.width).toBe(280);
    act(() => { terminal.props.sidebar.toggle(); });
    expect(terminal.props.sidebar.width).toBe(0);
    resize(351, 805);
    expect(terminal.props.sidebar).toBeUndefined();
    resize(960, 640);
    expect(terminal.props.sidebar.width).toBe(0);
    act(() => { terminal.props.sidebar.toggle(); });
    expect(terminal.props.sidebar.width).toBe(328);
    resize(844, 390);
    expect(terminal.props.sidebar).toBeUndefined();
    expect(renderer.root.findByType(LiveSessionView)).toBe(terminal);
    expect(renderer.root.findByType('HerdScreen' as never)).toBe(feed);
    expect(props.sessions.openAgentTerminal).not.toHaveBeenCalled();
  } finally {
    Object.assign(mockWindow, { width: 351, height: 805 });
    act(() => renderer?.unmount());
  }
});
