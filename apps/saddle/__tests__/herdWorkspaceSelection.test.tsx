import { chatCapability } from '../test-support/chatCapabilities';
import { HerdrAgentKind } from 'react-native-saddle-ssh';
import Clipboard from '@react-native-clipboard/clipboard';
import {
  act,
  create,
  type ReactTestInstance,
  type ReactTestRenderer,
} from 'react-test-renderer';
import type { ComponentProps } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AgentTypeIcon } from '../src/components/AgentTypeIcon';
import { HerdScreen } from '../src/components/HerdScreen';
import type { HerdHostQueue, HerdQueueAgent } from '../src/herdQueue';
import { AgentActionsPopup } from '../src/components/AgentActionsPopup';
import type { AgentInfo, AgentStatus, WorkspaceInfo } from '../src/types';
import { agentTranscriptService } from '../src/services/NativeTranscriptService';
import type { AgentChatState } from '../src/agentChat';
import type { HerdrClient } from '../src/services/HerdrClient';
import { appQueryClient } from '../src/services/appQueryClient';
import { discoverRemoteGitRepository, gitStatusQueryOptions, gitSummaryQueryOptions, loadRemoteGitStatus, remoteConnectionRequest } from '../src/services/remoteGitQueries';

jest.mock('react-native-saddle-ssh', () =>
  require('./mockSaddleSsh').createMockWhipSshModule(),
);
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Circle: 'Circle',
  Line: 'Line',
  Path: 'Path',
  Rect: 'Rect',
}));
jest.mock('react-native-svg/css', () => ({ LocalSvg: 'LocalSvg' }));
jest.mock('../src/lib/bundledAsset', () => ({
  bundledAsset: (asset: unknown) => asset,
}));
jest.mock('../src/components/ui/switch', () => ({ Switch: 'Switch' }));
jest.mock('../src/browser/native', () => ({
  supportsBrowserControl: () => true,
}));
jest.mock('../src/components/MachineIcon', () => ({ MachineIcon: 'MachineIcon' }));
jest.mock('lucide-react-native/icons/book-open', () => ('BookOpen'));
jest.mock('lucide-react-native/icons/bot', () => ('Bot'));
jest.mock('lucide-react-native/icons/chevron-right', () => ('ChevronRight'));
jest.mock('lucide-react-native/icons/circle-ellipsis', () => ('CircleEllipsis'));
jest.mock('lucide-react-native/icons/copy', () => ('Copy'));
jest.mock('lucide-react-native/icons/download', () => ('Download'));
jest.mock('lucide-react-native/icons/external-link', () => ('ExternalLink'));
jest.mock('lucide-react-native/icons/gamepad-2', () => ('Gamepad2'));
jest.mock('lucide-react-native/icons/globe', () => ('Globe2'));
jest.mock('lucide-react-native/icons/layers', () => ('Layers3'));
jest.mock('lucide-react-native/icons/play', () => ('Play'));
jest.mock('lucide-react-native/icons/pin', () => ('Pin'));
jest.mock('lucide-react-native/icons/plus', () => ('Plus'));
jest.mock('lucide-react-native/icons/rotate-ccw', () => ('RotateCcw'));
jest.mock('lucide-react-native/icons/rotate-ccw-clock', () => ('History'));
jest.mock('lucide-react-native/icons/search', () => ('Search'));
jest.mock('lucide-react-native/icons/server', () => ('Server'));
jest.mock('lucide-react-native/icons/settings', () => ('Settings'));
jest.mock('lucide-react-native/icons/sparkles', () => ('Sparkles'));
jest.mock('lucide-react-native/icons/square-terminal', () => ('SquareTerminal'));
jest.mock('lucide-react-native/icons/terminal', () => ('Terminal'));
jest.mock('lucide-react-native/icons/x', () => ('X'));
jest.mock('react-native-css-interop/jsx-runtime', () =>
  jest.requireActual('react/jsx-runtime'),
);
jest.mock('react-native', () => ({
  ActivityIndicator: 'ActivityIndicator',
  AppState: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
  FlatList: (listProps: {
    data: unknown[];
    ListHeaderComponent?: unknown;
    renderItem: (item: { item: unknown }) => unknown;
  }) => {
    const React = jest.requireActual('react');
    return React.createElement(
      'FlatList',
      listProps,
      listProps.ListHeaderComponent ?? null,
      listProps.data.map((item, index) =>
        React.createElement(
          React.Fragment,
          { key: index },
          listProps.renderItem({ item }),
        ),
      ),
    );
  },
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  Modal: 'Modal',
  PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
  Platform: { OS: 'android' },
  Pressable: 'Pressable',
  RefreshControl: 'RefreshControl',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles: unknown) => styles },
  TextInput: 'TextInput',
  View: 'View',
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  cancelAnimation: jest.fn(),
  Easing: {
    out: (value: unknown) => value,
    inOut: (value: unknown) => value,
    cubic: 'cubic',
    quad: 'quad',
  },
  useAnimatedStyle: (style: () => Record<string, unknown>) =>
    new Proxy({}, { get: (_target, property: string) => style()[property] }),
  useSharedValue: jest.fn((value: unknown) => {
    const React = jest.requireActual('react');
    return React.useRef({ value }).current;
  }),
  withDelay: (_delay: number, value: unknown) => value,
  withSpring: (value: unknown) => value,
  withTiming: jest.fn((value: unknown) => value),
}));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: jest.fn((fn, ...args) => fn(...args)),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: jest.fn(() => ({ bottom: 0 })),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values?: { count?: number }) => key === 'herd.gitChanges'
    ? `${values?.count} changed` : key === 'herd.gitClean' ? 'clean' : key }),
}));
jest.mock('@/src/herdQueue', () => jest.requireActual('../src/herdQueue'));
jest.mock(
  '@/src/lib/herdTabSwipeActions',
  () => jest.requireActual('../src/lib/herdTabSwipeActions'),
);
jest.mock('@/src/lib/motion', () => ({ DEFAULT_SPRING_CONFIG: {} }));
jest.mock(
  '@/src/lib/herdrCreationFlows',
  () => ({
    createWorkspaceAndSelect: jest.fn(),
  }),
);
jest.mock(
  '@/src/lib/inFlightSubmission',
  () => ({
    ...jest.requireActual('../src/lib/inFlightSubmission'),
  }),
);
jest.mock(
  '@/src/lib/utils',
  () => ({ cn: (...values: unknown[]) => values.filter(Boolean).join(' ') }),
);
jest.mock(
  '@/src/hooks/useKeyboardInset',
  () => ({
    useKeyboardInset: () => ({ inset: 0, resetInset: jest.fn() }),
  }),
);
jest.mock(
  '@/src/lib/terminalFonts',
  () => ({ terminalFontFamily: 'monospace' }),
);
jest.mock(
  '@/src/theme',
  () => ({
    appGlassControlStyle: () => undefined,
    colorWithAlpha: (color: string) => color,
    radii: { sm: 8, md: 12, lg: 18, xl: 24, full: 999 },
    statusColor: () => '#000',
    sessionTabStatusColor: jest.requireActual('../src/theme').sessionTabStatusColor,
    useTheme: () => ({
      colors: {
        error: '#f00',
        primary: '#00f',
        text: '#000',
        textSecondary: '#333',
        textTertiary: '#666',
      },
    }),
  }),
);
jest.mock('../src/components/app-ui', () => ({
  AgentStatusMedallion: 'AgentStatusMedallion',
  StatusBadge: 'StatusBadge',
  HerdrMark: 'HerdrMark',
  hapticPress: (handler: () => void) => handler,
}));
jest.mock('../src/components/AppAlertPopup', () => ({
  AppAlertPopup: 'AppAlertPopup',
}));
jest.mock('../src/components/ConfirmationPopup', () => ({
  ConfirmationPopup: 'ConfirmationPopup',
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassBackdrop: 'GlassBackdrop',
  GlassSurface: 'GlassSurface',
  useAppGlassEnabled: () => false,
}));
jest.mock('../src/components/LiveSessionRail', () => ({
  LiveSessionRail: 'LiveSessionRail',
}));
jest.mock('../src/components/ResourceEditorSheet', () => ({
  ResourceEditorField: 'ResourceEditorField',
  ResourceEditorSheet: 'ResourceEditorSheet',
}));
jest.mock('../src/components/WorkspaceRail', () => ({
  WorkspaceRail: 'WorkspaceRail',
}));
jest.mock('../src/components/ui/button', () => ({ Button: 'Button' }));
jest.mock('../src/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('../src/components/ui/input', () => ({ Input: 'Input' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));

function workspace(id: string, focused = false): WorkspaceInfo {
  return {
    workspace_id: id,
    number: 1,
    label: id,
    focused,
    pane_count: 0,
    tab_count: 0,
    active_tab_id: `${id}-tab`,
    agent_status: 'idle',
  };
}

function queue(workspaces: WorkspaceInfo[]): HerdHostQueue {
  return {
    id: 'host-1',
    label: 'Host 1',
    address: 'host-1.example.test',
    running: true,
    refreshing: false,
    agents: [],
    workspaces,
    tabs: [],
  };
}

function props(overrides: Record<string, unknown> = {}) {
  return {
    queues: [queue([workspace('space-a', true), workspace('space-b')])],
    agents: [],
    sessions: [],
    selectedHostId: 'host-1',
    workspaceFilterId: 'space-a',
    agentCommand: 'codex',
    commandHistory: [],
    onSelectHost: jest.fn(),
    onWorkspaceFilterChange: jest.fn(),
    onCloseHost: jest.fn(),
    onNewHost: jest.fn(),
    onSelectWorkspace: jest.fn(),
    onFocusWorkspace: jest.fn().mockResolvedValue(undefined),
    onCreateWorkspace: jest.fn(),
    onRenameWorkspace: jest.fn(),
    onCloseWorkspace: jest.fn(),
    onCloseTab: jest.fn(),
    onRefresh: jest.fn(),
    onOpenTerminal: jest.fn(),
    onOpenFiles: jest.fn(),
    onLaunchTab: jest.fn(),
    onOpenSpace: jest.fn(),
    onStartServer: jest.fn(),
    onCheckHerdr: jest.fn().mockResolvedValue({ installed: true, installCommand: '' }),
    onInstallHerdr: jest.fn(),
    onOpenHerdrInstallation: jest.fn(),
    herdrInstallations: {},
    onOpenSshShell: jest.fn(),
    ...overrides,
  };
}

function findHost(root: ReactTestInstance, type: string): ReactTestInstance {
  return root.find(node => node.type === type);
}

// The Tonal Feed list interleaves section and host headers with agent rows;
// these assertions concern which agents are listed, in what order.
function feedAgents(root: ReactTestInstance): HerdQueueAgent[] {
  return (findHost(root, 'FlatList').props.data as { kind: string; item?: HerdQueueAgent }[])
    .filter(entry => entry.kind === 'agent')
    .map(entry => entry.item!);
}

// Agent rows show their status as a capitalised label beside the status stripe.
const STATUS_LABELS = ['Idle', 'Working', 'Blocked', 'Done', 'Unknown'];
function rowStatusLabels(root: ReactTestInstance): string[] {
  return root.findAll(node => String(node.type) === 'Text' && STATUS_LABELS.includes(node.props.children))
    .map(node => node.props.children);
}

describe('Herd workspace selection intent', () => {
  let renderer: ReactTestRenderer;

  afterEach(() => {
    act(() => renderer?.unmount());
    agentTranscriptService.reset();
  });

  test.each(['space-a', 'space-b'])('closes %s directly and clears the filter only when closing the selected space', async workspaceId => {
    const screenProps = props();
    screenProps.onCloseWorkspace.mockResolvedValue(undefined);
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    const target = screenProps.queues[0].workspaces.find(item => item.workspace_id === workspaceId)!;
    await act(async () => { await findHost(renderer.root, 'WorkspaceRail').props.onClose(target); });
    expect(screenProps.onCloseWorkspace).toHaveBeenCalledWith('host-1', workspaceId);
    expect(renderer.root.findAll(node => String(node.type) === 'ConfirmationPopup' && node.props.visible)).toHaveLength(0);
    if (workspaceId === 'space-a') expect(screenProps.onWorkspaceFilterChange).toHaveBeenCalledWith('host-1', null);
    else expect(screenProps.onWorkspaceFilterChange).not.toHaveBeenCalled();
  });

  test('does not submit a second space close while the first close is pending', async () => {
    const screenProps = props();
    let finish!: () => void;
    screenProps.onCloseWorkspace.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    const rail = findHost(renderer.root, 'WorkspaceRail');
    const close = rail.props.onClose;
    act(() => {
      void close(screenProps.queues[0].workspaces[0]);
      void close(screenProps.queues[0].workspaces[1]);
    });
    expect(screenProps.onCloseWorkspace).toHaveBeenCalledTimes(1);
    expect(findHost(renderer.root, 'WorkspaceRail').props.busy).toBe(true);
    await act(async () => { finish(); });
    expect(findHost(renderer.root, 'WorkspaceRail').props.busy).toBe(false);
  });

  test('reports a failed space close without clearing the selected space', async () => {
    const screenProps = props();
    screenProps.onCloseWorkspace.mockRejectedValue(new Error('Close failed'));
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    await act(async () => { await findHost(renderer.root, 'WorkspaceRail').props.onClose(screenProps.queues[0].workspaces[0]); });
    expect(screenProps.onWorkspaceFilterChange).not.toHaveBeenCalled();
    expect(findHost(renderer.root, 'AppAlertPopup').props.message).toContain('Close failed');
  });

  test.each(['offline', 'stopped'] as const)('does not close a space while the host is %s', state => {
    const screenProps = props({ offline: state === 'offline' });
    if (state === 'stopped') screenProps.queues[0].running = false;
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    act(() => { void findHost(renderer.root, 'WorkspaceRail').props.onClose(screenProps.queues[0].workspaces[0]); });
    expect(screenProps.onCloseWorkspace).not.toHaveBeenCalled();
  });

  test('a ready single host keeps its rail hidden and space actions available during refreshes', async () => {
    const screenProps = props({
      sessions: [{
        hostId: 'host-1',
        label: 'Host 1',
        status: 'ready',
        agentStatus: 'idle',
        terminalCount: 1,
      }],
    });
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });

    for (const refreshing of [true, false]) {
      act(() => {
        renderer.update(<HerdScreen
          {...screenProps}
          queues={screenProps.queues.map(host => ({ ...host, refreshing }))}
        />);
      });
      expect(renderer.root.findAll(node => String(node.type) === 'LiveSessionRail')).toHaveLength(0);
      expect(findHost(renderer.root, 'WorkspaceRail').props.busy).toBe(false);
      await act(async () => {
        findHost(renderer.root, 'WorkspaceRail').props.onSelect('space-b');
      });
    }
    expect(screenProps.onFocusWorkspace).toHaveBeenCalledTimes(2);
    expect(screenProps.onFocusWorkspace).toHaveBeenCalledWith('host-1', 'space-b');
  });

  test('does not render the legacy LiveSessionRail and keeps all sections visible when tapping a top chip', () => {
    const screenProps = props({
      queues: [
        { ...queue([workspace('space-a', true)]), id: 'host-1', label: 'Cherusci' },
        { ...queue([workspace('space-b', true)]), id: 'host-2', label: 'Orchard' },
      ],
      sessions: [
        { hostId: 'host-1', label: 'Cherusci', status: 'ready', agentStatus: 'idle', terminalCount: 1 },
        { hostId: 'host-2', label: 'Orchard', status: 'connecting', agentStatus: 'idle', terminalCount: 1 },
      ],
    });
    act(() => {
      renderer = create(<HerdScreen {...screenProps} />);
    });
    expect(renderer.root.findAll(node => String(node.type) === 'LiveSessionRail')).toHaveLength(0);
    const orchardChip = renderer.root.find(
      node =>
        String(node.type) === 'Pressable' &&
        node.props.accessibilityRole === 'button' &&
        node.findAll(child => String(child.type) === 'Text' && child.props.children === 'Orchard').length > 0,
    );
    act(() => {
      orchardChip.props.onPress();
    });
    const hostHeaders = (findHost(renderer.root, 'FlatList').props.data as { kind: string; key: string }[])
      .filter(entry => entry.kind === 'host-header')
      .map(entry => entry.key);
    expect(hostHeaders).toEqual(['host:host-1', 'host:host-2']);
  });

  function agentTray(
    overrides: Record<string, unknown> = {},
  ): ComponentProps<typeof HerdScreen> {
    const agent: AgentInfo = {
      pane_id: 'pane-1',
      terminal_id: 'terminal-1',
      workspace_id: 'space-a',
      tab_id: 'tab-1',
      focused: false,
      agent: 'codex',
      agent_status: 'idle',
      revision: 1,
    };
    return props({
      agents: [
        {
          hostId: 'host-1',
          hostLabel: 'Host 1',
          agent,
          workspaceLabel: 'space-a',
          tabLabel: 'tab-1',
          primaryLabel: 'space-a',
          control: {
            terminalId: 'terminal-1',
            kind: HerdrAgentKind.Codex,
            sessionId: 'session-1',
          },
        },
      ],
      onRestartAgent: jest.fn().mockResolvedValue(undefined),
      onCopyAgent: jest.fn().mockResolvedValue(undefined),
      ...overrides,
    });
  }

  test('both Codex approval phases keep a focused row steady while the host still reports working', () => {
    const tray = agentTray();
    const item = tray.agents[0];
    const title = 'Explain terminal link handling | project';
    const screen = (frame: string) => {
      const terminal_title = `[ ${frame} ] Action Required | ${title}`;
      return <HerdScreen {...tray} agents={[{ ...item, tabLabel: terminal_title, agent: {
        ...item.agent, focused: true, agent_status: 'working', terminal_title, terminal_title_stripped: title,
      } }]} />;
    };
    act(() => { renderer = create(screen('!')); });
    for (const phase of ['!', '.']) {
      act(() => { renderer.update(screen(phase)); });
      expect(rowStatusLabels(renderer.root)).toEqual(['Blocked']);
      expect(renderer.root.findAll(node => String(node.type) === 'Text' && node.props.children === title)).toHaveLength(1);
      const row = renderer.root.find(node => String(node.type) === 'Pressable'
        && node.props.accessibilityLabel?.startsWith('herd.openAgentTerminal'));
      expect(row.props.accessibilityLabel).toMatch(/Blocked$/);
      expect(feedAgents(renderer.root)[0].agent.agent_status).toBe('working');
    }
  });

  test('Codex keeps its name while its status line changes, then clears stale detail on idle', () => {
    const tray = agentTray();
    const item = tray.agents[0];
    const screen = (agent_status: AgentStatus, title: string) =>
      <HerdScreen {...tray} agents={[{ ...item, agent: { ...item.agent, agent_status, title } }]} />;
    const labels = () => renderer.root.findAll(node => String(node.type) === 'Text').map(node => node.props.children);
    act(() => { renderer = create(screen('working', 'Running tests')); });
    expect(labels()).toEqual(expect.arrayContaining(['tab-1', 'Running tests']));
    act(() => { renderer.update(screen('blocked', 'Approve npm test?')); });
    expect(labels()).toEqual(expect.arrayContaining(['tab-1', 'Approve npm test?']));
    expect(labels()).not.toContain('Running tests');
    act(() => { renderer.update(screen('idle', 'Approve npm test?')); });
    expect(labels()).not.toContain('Approve npm test?');
  });

  test('search filters tabs and paths and clearing restores the current view', () => {
    const screenProps = agentTray();
    const first = screenProps.agents[0];
    first.tabLabel = 'Terminal One';
    first.agent.cwd = '/srv/project';
    first.agent.foreground_cwd = '/tmp/build';
    screenProps.agents = [first, {
      ...first,
      tabLabel: 'Terminal Two',
      agent: { ...first.agent, pane_id: 'pane-2', terminal_id: 'terminal-2', tab_id: 'tab-2', cwd: '/home/user', foreground_cwd: undefined },
    }];
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    const search = (query: string) => {
      act(() => { renderer.root.find(node =>
        String(node.type) === 'TextInput' && node.props.accessibilityLabel === 'herd.searchAgents',
      ).props.onChangeText(query); });
      return feedAgents(renderer.root);
    };
    expect(search('PROJECT')).toEqual([first]);
    expect(search('build')).toEqual([first]);
    expect(search('terminal')).toEqual(screenProps.agents);
    expect(search('no match')).toEqual([]);
    const empty = findHost(renderer.root, 'FlatList').props.ListEmptyComponent;
    expect(empty.props.children[1].props.children).toBe('herd.noMatchingAgents');
    act(() => { renderer.root.find(node =>
      String(node.type) === 'Pressable' && node.props.accessibilityLabel === 'herd.closeSearch',
    ).props.onPress(); });
    expect(feedAgents(renderer.root)).toEqual(screenProps.agents);
  });

  test('cards show available Git state after the agent type without fetching it, and follow cache changes', async () => {
    const native = {
      runtimeId: 'herd-git',
      status: () => ({ state: 'connected', generation: 1n }),
      discoverGitRepository: jest.fn().mockResolvedValue({ root: '/repo', hasHead: true }),
      gitStatus: jest.fn().mockResolvedValue([{ path: 'file.ts' }]),
      gitSummary: jest.fn().mockResolvedValue({ branch: 'feature/review', commits: [] }),
    };
    const client = { native, activeNative: native } as unknown as HerdrClient;
    const connection = remoteConnectionRequest(client);
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);
    await Promise.all([
      discoverRemoteGitRepository(connection, '/repo'), loadRemoteGitStatus(connection, '/repo'),
      appQueryClient.fetchInfiniteQuery(gitSummaryQueryOptions(connection, '/repo')),
    ]);
    now.mockReturnValue(61_000);
    native.discoverGitRepository.mockClear();
    native.gitStatus.mockClear();
    native.gitSummary.mockClear();
    const screenProps = agentTray({ getClient: () => client });
    screenProps.agents[0].agent.cwd = '/repo/src';
    await act(async () => { renderer = create(<HerdScreen {...screenProps} />); });
    const texts = () => renderer.root.findAll(node => String(node.type) === 'Text').map(node => node.props.children);
    expect(texts()).toContain('space-a · feature/review · 1 changed');
    await act(async () => {
      appQueryClient.setQueryData(gitStatusQueryOptions(connection, '/repo').queryKey, []);
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(texts()).toContain('space-a · feature/review · clean');
    expect(native.discoverGitRepository).not.toHaveBeenCalled();
    expect(native.gitStatus).not.toHaveBeenCalled();
    expect(native.gitSummary).not.toHaveBeenCalled();
    now.mockRestore();
  });

  test.each([
    { sessionAgent: 'claude', agentType: 'codex', expected: ['claude'] },
    { sessionAgent: undefined, agentType: 'codex', expected: ['codex'] },
    { sessionAgent: undefined, agentType: undefined, expected: [] },
  ])('cards show only agent types when session type is $sessionAgent and detected type is $agentType', ({ sessionAgent, agentType, expected }) => {
    const screenProps = agentTray();
    const { agent } = screenProps.agents[0];
    agent.name = 'in';
    agent.display_agent = 'in';
    agent.agent = agentType;
    agent.agent_session = sessionAgent
      ? { agent: sessionAgent, source: 'herdr', kind: 'id', value: 'session-1' }
      : undefined;

    act(() => { renderer = create(<HerdScreen {...screenProps} />); });

    const texts = renderer.root.findAll(node => String(node.type) === 'Text');
    expect(renderer.root.findAllByType(AgentTypeIcon).map(node => node.props.agent)).toEqual(expected);
    expect(texts.map(node => node.props.children)).not.toContain('in');
  });

  test.each([
    ['claude', true],
    ['codex', true],
    ['opencode', true],
    ['gemini', false],
    ['cursor', false],
  ] as const)('cards show the chat indicator for %s only when supported', (agentType, supported) => {
    const screenProps = agentTray();
    screenProps.agents[0].agent.chat = chatCapability(supported ? `${agentType}-id` : 'unknown-session-overrides-label');
    screenProps.agents[0].agent.agent_session = {
      agent: agentType, source: 'herdr', kind: 'id', value: 'session-1',
    };
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    expect(renderer.root.findAll(node => String(node.type) === 'Icon' && node.props.as === 'BookOpen'))
      .toHaveLength(supported ? 1 : 0);
  });

  test('cards keep tab names and show only their loaded conversation title at the bottom', () => {
    const screenProps = agentTray({ selectedHostId: null, workspaceFilterId: null });
    const first = screenProps.agents[0];
    first.tabLabel = 'My manual tab';
    first.workspaceLabel = 'Project space';
    first.primaryLabel = 'Project space · My manual tab';
    first.agent.agent_session = { agent: 'codex', source: 'herdr', kind: 'id', value: 'session-1' };
    screenProps.agents = [first, {
      ...first, tabLabel: 'Other tab', primaryLabel: 'Other tab',
      agent: { ...first.agent, pane_id: 'pane-2', terminal_id: 'terminal-2', tab_id: 'tab-2',
        agent_session: { agent: 'claude', source: 'herdr', kind: 'id', value: 'session-2' } },
    }];
    const activate = jest.spyOn(agentTranscriptService, 'activate');
    const titleState = (sessionId: string, title?: string): AgentChatState => ({
      sessionId, status: 'live', revision: 1,
      transcript: { sessionId, info: { id: sessionId, title }, messages: [], turns: [] },
    });
    const publish = (index: number, title: string) => {
      const { agent } = screenProps.agents[index];
      agentTranscriptService.titles.observe('host-1', agent, {
        paneId: agent.pane_id, terminalId: agent.terminal_id,
        agent: index === 0 ? 'codex' : 'claude', sessionId: agent.agent_session!.value,
      }, titleState(agent.agent_session!.value, title));
    };
    const texts = () => renderer.root.findAll(node => String(node.type) === 'Text')
      .map(node => node.props.children);

    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    expect(texts()).toContain('My manual tab');
    const context = renderer.root.findAll(node =>
      String(node.type) === 'Text' && node.props.children === 'Project space')[0];
    expect(context.parent!.children.map(child =>
      typeof child === 'string' ? child : child.props.children ?? child.type,
    )).toEqual([expect.any(Function), 'Project space']);
    expect(context.parent!.findByType(AgentTypeIcon).props.agent).toBe('codex');
    expect(texts()).toContain('Host 1');
    expect(texts()).not.toContain('Loaded conversation');
    act(() => { publish(0, 'Loaded conversation'); });
    expect(texts()).toContain('My manual tab');
    const subtitle = renderer.root.find(node =>
      String(node.type) === 'Text' && node.props.children === 'Loaded conversation');
    expect(subtitle.props.className).toContain('text-[11px]');
    expect(subtitle.props.numberOfLines).toBe(1);
    expect(subtitle.parent!.children.at(-1)).toBe(subtitle);
    act(() => { publish(1, 'Claude conversation'); publish(0, 'Updated conversation'); });
    expect(texts()).toEqual(expect.arrayContaining(['Updated conversation', 'Claude conversation']));
    expect(texts()).not.toContain('Loaded conversation');

    const switched = { ...screenProps, agents: screenProps.agents.map((item, index) => index ? item : {
      ...item, agent: { ...item.agent,
        agent_session: { ...item.agent.agent_session!, value: 'resumed-session' } },
    }) };
    act(() => { renderer.update(<HerdScreen {...switched} />); });
    expect(texts()).not.toContain('Updated conversation');
    expect(texts()).toContain('Claude conversation');
    expect(activate).not.toHaveBeenCalled();
    activate.mockRestore();
  });

  function openAgentMenu() {
    const row = renderer.root.find(
      node =>
        String(node.type) === 'Pressable' &&
        node.props.accessibilityActions?.some(
          (action: { name: string }) => action.name === 'agent-actions',
        ),
    );
    act(() => {
      row.props.onLongPress();
    });
  }

  test.each([0, 24, 34])(
    'the queue can scroll its last card above the New button with a %i-pixel safe area',
    bottom => {
      const insets = { top: 0, right: 0, bottom, left: 0 };
      jest.mocked(useSafeAreaInsets).mockReturnValueOnce(insets);
      const screenProps = agentTray();
      act(() => {
        renderer = create(<HerdScreen {...screenProps} />);
      });

      const list = findHost(renderer.root, 'FlatList');
      // The bottom navigation is gone; the extended New button floats over the
      // queue instead. It sits 12 pixels above max(bottom, 16) and is 48
      // pixels tall. Preserve the queue's existing 32-pixel breathing room.
      const fab = renderer.root.find(
        node => String(node.type) === 'Pressable' && node.props.accessibilityLabel === 'hosts.add',
      );
      const fabStyle = fab.props.style as { bottom: number };
      expect(fabStyle.bottom).toBe(Math.max(bottom, 16) + 12);
      expect(list.props.contentContainerStyle?.paddingBottom).toBe(
        fabStyle.bottom + 48 + 32,
      );
      const lastCard = renderer.root.findAll(
        node => String(node.type) === 'Pressable' && node.props.onLongPress,
      ).at(-1)!;
      act(() => { lastCard.props.onPress(); });
      expect(screenProps.onOpenTerminal).toHaveBeenCalledWith(
        'host-1',
        screenProps.agents[0].agent,
      );
    },
  );

  function findAgentTray() {
    return renderer.root.find(
      node => typeof node.props.accessibilityElementsHidden === 'boolean',
    );
  }

  test('a short swipe restores the row and a deliberate swipe closes after its animation', async () => {
    const onCloseTab = jest.fn().mockResolvedValue(undefined);
    act(() => {
      renderer = create(<HerdScreen {...agentTray({ onCloseTab })} />);
    });
    const row = renderer.root.find(
      node =>
        String(node.type) === 'AnimatedView' && node.props.onPanResponderGrant,
    );
    expect(findAgentTray().props.style.width).toBe(0);
    expect(findAgentTray().props.style.opacity).toBe(0);
    expect(
      row.props.onMoveShouldSetPanResponderCapture(null, { dx: -10, dy: 2 }),
    ).toBe(true);
    expect(
      row.props.onMoveShouldSetPanResponderCapture(null, { dx: 40, dy: 2 }),
    ).toBe(false);
    const container = row.parent!;
    act(() => {
      container.props.onLayout({
        nativeEvent: { layout: { width: 350, height: 100 } },
      });
    });
    act(() => {
      row.props.onPanResponderGrant();
      row.props.onPanResponderMove(null, { dx: -40 });
    });
    expect(findAgentTray().props.style.width).toBe(40);
    expect(findAgentTray().props.style.opacity).toBe(1);
    act(() => {
      row.props.onPanResponderRelease(null, { dx: -40, vx: 0 });
    });
    expect(findAgentTray().props.style.width).toBe(0);
    expect(onCloseTab).not.toHaveBeenCalled();
    act(() => {
      row.props.onPanResponderGrant();
      row.props.onPanResponderMove(null, { dx: -200 });
    });
    expect(findAgentTray().props.style.width).toBe(144);
    act(() => {
      row.props.onPanResponderRelease(null, { dx: -100, vx: 0 });
    });
    expect(onCloseTab).not.toHaveBeenCalled();
    const completed = jest
      .requireMock('react-native-reanimated')
      .withTiming.mock.calls.at(-1)[2];
    await act(async () => {
      completed(true);
    });
    expect(onCloseTab).toHaveBeenCalledTimes(1);
    expect(onCloseTab).toHaveBeenCalledWith('host-1', 'tab-1');
  });

  test('an interrupted close animation restores the row without closing the tab', async () => {
    const onCloseTab = jest.fn();
    act(() => {
      renderer = create(<HerdScreen {...agentTray({ onCloseTab })} />);
    });
    const row = renderer.root.find(
      node =>
        String(node.type) === 'AnimatedView' && node.props.onPanResponderGrant,
    );
    act(() => {
      row.parent!.props.onLayout({
        nativeEvent: { layout: { width: 350, height: 100 } },
      });
      row.props.onPanResponderGrant();
      row.props.onPanResponderRelease(null, { dx: -100, vx: 0 });
    });
    const completed = jest
      .requireMock('react-native-reanimated')
      .withTiming.mock.calls.at(-1)[2];
    await act(async () => {
      completed(false);
    });
    expect(onCloseTab).not.toHaveBeenCalled();
    expect(findAgentTray().props.style.width).toBe(0);
    expect(row.parent!.parent!.props.style.height).toBeUndefined();
    expect(
      row.props.onMoveShouldSetPanResponderCapture(null, { dx: -30, dy: 1 }),
    ).toBe(true);
  });

  test('directories collapse independently and surface delegated work on the main window', () => {
    const screenProps = agentTray();
    const template = screenProps.agents[0];
    const parent = {
      ...template, corePinned: false,
      coreHierarchy: { ancestors: [], depth: 0, descendantCount: 2, groupStatus: 'blocked' as const, delegated: false },
    };
    const child = {
      ...template, corePinned: false,
      agent: { ...template.agent, terminal_id: 'child', pane_id: 'child-pane', name: 'worker', agent_status: 'blocked' as const },
      coreHierarchy: { parentTerminalId: parent.agent.terminal_id, ancestors: [parent.agent.terminal_id], depth: 1, descendantCount: 1, groupStatus: 'blocked' as const, delegated: true },
    };
    const grandchild = {
      ...template, corePinned: false,
      agent: { ...template.agent, terminal_id: 'grandchild', pane_id: 'grandchild-pane', agent_status: 'unknown' as const },
      coreHierarchy: { parentTerminalId: 'child', ancestors: [parent.agent.terminal_id, 'child'], depth: 2, descendantCount: 0, groupStatus: 'unknown' as const, delegated: true },
    };
    screenProps.agents = [parent, child, grandchild];
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    const list = () => feedAgents(renderer.root);
    const directory = () => renderer.root.find(node => String(node.type) === 'Pressable'
      && node.props.accessibilityState?.expanded !== undefined && node.props.accessibilityHint === undefined
      && node.props.accessibilityState?.disabled === false);
    expect(list()).toEqual([parent]);
    expect(rowStatusLabels(renderer.root)).toEqual(['Blocked']);
    act(() => { directory().props.onPress(); });
    expect(list()).toEqual([]);
    expect(directory().props.accessibilityState.expanded).toBe(false);
    expect(directory().findAll(node => node.props.children === 'herd.directoryBlocked').length).toBeGreaterThan(0);
    act(() => { renderer.root.find(node => String(node.type) === 'TextInput' && node.props.accessibilityLabel === 'herd.searchAgents').props.onChangeText(parent.tabLabel); });
    expect(list()).toEqual([parent]);
    act(() => { renderer.root.find(node => String(node.type) === 'Pressable' && node.props.accessibilityLabel === 'herd.closeSearch').props.onPress(); });
    expect(list()).toEqual([]);
    act(() => { directory().props.onPress(); });
    const orphan = { ...child, coreHierarchy: { ...child.coreHierarchy, parentTerminalId: undefined, ancestors: [], depth: 0 } };
    act(() => { renderer.update(<HerdScreen {...screenProps} agents={[orphan]} />); });
    expect(list()).toEqual([orphan]);
    const open = renderer.root.find(node => String(node.type) === 'Pressable' && node.props.accessibilityLabel?.startsWith('herd.openAgentTerminal'));
    act(() => { open.props.onPress(); });
    expect(screenProps.onOpenTerminal).toHaveBeenCalledWith('host-1', child.agent);
    expect(open.props.accessibilityActions.map((action: { name: string }) => action.name)).not.toContain('close-tab');
    act(() => { open.props.onAccessibilityAction({ nativeEvent: { actionName: 'close-tab' } }); });
    expect(screenProps.onCloseTab).not.toHaveBeenCalled();
  });

  test('legacy parent-like labels never create a hierarchy or hide rows', () => {
    const screenProps = agentTray();
    const parent = screenProps.agents[0];
    const child = { ...parent, agent: { ...parent.agent, terminal_id: 'child', pane_id: 'child-pane', state_labels: { 'hc.parent': parent.agent.terminal_id } } };
    screenProps.agents = [parent, child];
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    expect(feedAgents(renderer.root)).toEqual([parent, child]);
    expect(renderer.root.findAll(node => String(node.type) === 'Pressable' && node.props.accessibilityLabel === 'herd.toggleChildren')).toHaveLength(0);
  });

  test('shared attention actions are present only on Core agent rows', async () => {
    const onSetAgentPinned = jest.fn().mockResolvedValue(undefined);
    const onMarkAgentUnread = jest.fn().mockResolvedValue(undefined);
    const tray = agentTray({ onSetAgentPinned, onMarkAgentUnread });
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    openAgentMenu();
    expect(renderer.root.findByType(AgentActionsPopup).props.corePinned).toBeUndefined();
    expect(renderer.root.findAll(node => String(node.type) === 'Switch' && node.props.accessibilityLabel === 'herd.pinAgent')).toHaveLength(0);
    act(() => { renderer.update(<HerdScreen {...tray} agents={tray.agents.map(item => ({ ...item, corePinned: false }))} />); });
    const menu = renderer.root.findByType(AgentActionsPopup);
    expect(menu.props.corePinned).toBe(false);
    await act(async () => menu.props.onPinChange(true));
    expect(onSetAgentPinned).toHaveBeenCalledWith('host-1', tray.agents[0].agent.terminal_id, true);
    await act(async () => menu.props.onMarkUnread());
    expect(onMarkAgentUnread).toHaveBeenCalledWith('host-1', tray.agents[0].agent.terminal_id);
  });

  test('long press opens a glass actions menu instead of remote files', () => {
    const onOpenFiles = jest.fn();
    act(() => {
      renderer = create(<HerdScreen {...agentTray({ onOpenFiles })} />);
    });
    expect(renderer.root.findByType(AgentActionsPopup).props.visible).toBe(
      false,
    );
    openAgentMenu();
    const menu = renderer.root.findByType(AgentActionsPopup);
    expect(menu.props.visible).toBe(true);
    expect(
      menu.findAll(node => String(node.type) === 'GlassSurface'),
    ).toHaveLength(1);
    expect(onOpenFiles).not.toHaveBeenCalled();
  });

  test('copies the latest session ID without duplicating or restarting the agent', () => {
    const tray = agentTray();
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    openAgentMenu();
    const menu = renderer.root.findByType(AgentActionsPopup);
    expect(menu.findByProps({ selectable: true }).props.children).toBe('session-1');

    act(() => {
      renderer.update(<HerdScreen {...tray} agents={tray.agents.map(item => ({
        ...item,
        control: { ...item.control!, sessionId: 'session-2' },
      }))} />);
    });
    expect(menu.findByProps({ selectable: true }).props.children).toBe('session-2');
    act(() => {
      menu.find(node => String(node.type) === 'Button' &&
        node.props.accessibilityLabel === 'herd.copySession').props.onPress();
    });
    expect(Clipboard.setString).toHaveBeenLastCalledWith('session-2');
    expect(tray.onCopyAgent).not.toHaveBeenCalled();
    expect(tray.onRestartAgent).not.toHaveBeenCalled();
    expect(menu.props.visible).toBe(true);
  });

  test.each(['id', 'path'] as const)(
    'shows and copies an integration-reported session %s for other agents',
    kind => {
      const tray = agentTray();
      tray.agents[0].control = undefined;
      tray.agents[0].agent.agent = 'pi';
      const value = kind === 'id' ? 'pi-session-1' : '/home/me/.pi/sessions/session.jsonl';
      tray.agents[0].agent.agent_session = {
        source: 'herdr:pi', agent: 'pi', kind, value,
      };
      act(() => { renderer = create(<HerdScreen {...tray} />); });
      openAgentMenu();
      const menu = renderer.root.findByType(AgentActionsPopup);
      expect(menu.findByProps({ selectable: true }).props.children).toBe(value);
      expect(menu.findAll(node => String(node.type) === 'Text' &&
        node.props.children === (kind === 'id' ? 'herd.sessionId' : 'herd.sessionPath'))).toHaveLength(1);
      act(() => {
        menu.find(node => String(node.type) === 'Button' &&
          node.props.accessibilityLabel === 'herd.copySession').props.onPress();
      });
      expect(Clipboard.setString).toHaveBeenLastCalledWith(value);
      expect(menu.findAll(node => ['herd.restart', 'herd.copyAgent', 'herd.reverseControl']
        .includes(node.props.accessibilityLabel))).toHaveLength(0);
    },
  );

  test.each([undefined, '   '])(
    'hides restart when the session ID is %s and keeps actions that do not require one',
    sessionId => {
      const tray = agentTray();
      tray.agents[0].control!.sessionId = sessionId;
      act(() => { renderer = create(<HerdScreen {...tray} />); });
      openAgentMenu();
      const menu = renderer.root.findByType(AgentActionsPopup);
      expect(menu.findAll(node => String(node.type) === 'Button' &&
        ['herd.restart', 'herd.copySession'].includes(node.props.accessibilityLabel))).toHaveLength(0);
      expect(menu.find(node => String(node.type) === 'Button' &&
        node.props.accessibilityLabel === 'herd.copyAgent').props.disabled).toBe(false);
    },
  );

  test('hides unsupported controls for a plain terminal tab', () => {
    const tray = agentTray();
    tray.agents[0].agent.agent = undefined;
    tray.agents[0].control = undefined;
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    openAgentMenu();
    const menu = renderer.root.findByType(AgentActionsPopup);
    expect(menu.findAll(node => ['herd.restart', 'herd.copyAgent', 'herd.reverseControl', 'herd.copySession']
      .includes(node.props.accessibilityLabel))).toHaveLength(0);
    expect(menu.findAll(node => String(node.type) === 'Text' &&
      node.props.children === 'herd.noAgentActions')).toHaveLength(1);
  });

  test('a busy agent requires confirmation before restarting', async () => {
    const onRestartAgent = jest.fn().mockResolvedValue(undefined);
    const tray = agentTray({ onRestartAgent });
    tray.agents[0].agent.agent_status = 'working';
    act(() => {
      renderer = create(<HerdScreen {...tray} />);
    });
    openAgentMenu();
    const restart = renderer.root.find(
      node =>
        String(node.type) === 'Button' &&
        node.props.accessibilityLabel === 'herd.restart',
    );
    expect(restart.findAll(node => String(node.type) === 'Text')).toHaveLength(
      0,
    );
    act(() => {
      restart.props.onPress();
    });
    expect(onRestartAgent).not.toHaveBeenCalled();
    const confirmation = renderer.root.find(
      node =>
        String(node.type) === 'ConfirmationPopup' &&
        node.props.title === 'herd.restartAgent',
    );
    expect(confirmation.props.visible).toBe(true);
    await act(async () => {
      confirmation.props.onConfirm();
    });
    expect(onRestartAgent).toHaveBeenCalledWith('host-1', 'terminal-1');
  });

  test.each([
    ['', undefined],
    ['  My copy  ', 'My copy'],
  ])(
    'Copy prompts before creating with optional name %s',
    async (draft, label) => {
      const onCopyAgent = jest.fn().mockResolvedValue(undefined);
      const onRestartAgent = jest.fn();
      const onCloseTab = jest.fn();
      act(() => {
        renderer = create(
          <HerdScreen
            {...agentTray({ onCopyAgent, onRestartAgent, onCloseTab })}
          />,
        );
      });
      openAgentMenu();
      const copy = renderer.root
        .findByType(AgentActionsPopup)
        .find(
          node =>
            String(node.type) === 'Button' &&
            node.props.accessibilityLabel === 'herd.copyAgent',
        );
      expect(copy.findAll(node => String(node.type) === 'Text')).toHaveLength(
        0,
      );
      act(() => {
        copy.props.onPress();
      });
      expect(onCopyAgent).not.toHaveBeenCalled();
      const prompt = renderer.root.find(
        node =>
          String(node.type) === 'ResourceEditorSheet' &&
          node.props.title === 'herd.copyAgent',
      );
      expect(prompt.props.visible).toBe(true);
      const input = prompt.find(
        node =>
          String(node.type) === 'Input' &&
          node.props.accessibilityLabel === 'herd.tabName',
      );
      act(() => {
        input.props.onChangeText(draft);
      });
      await act(async () => prompt.props.onSave());
      expect(onCopyAgent).toHaveBeenCalledWith('host-1', 'terminal-1', label);
      expect(prompt.props.visible).toBe(false);
      expect(onRestartAgent).not.toHaveBeenCalled();
      expect(onCloseTab).not.toHaveBeenCalled();
    },
  );

  test('cancelling the Copy name prompt creates nothing', () => {
    const onCopyAgent = jest.fn();
    act(() => {
      renderer = create(<HerdScreen {...agentTray({ onCopyAgent })} />);
    });
    openAgentMenu();
    const copy = renderer.root
      .findByType(AgentActionsPopup)
      .find(
        node =>
          String(node.type) === 'Button' &&
          node.props.accessibilityLabel === 'herd.copyAgent',
      );
    act(() => {
      copy.props.onPress();
    });
    const prompt = renderer.root.find(
      node =>
        String(node.type) === 'ResourceEditorSheet' &&
        node.props.title === 'herd.copyAgent',
    );
    act(() => {
      prompt.props.onClose();
    });
    expect(prompt.props.visible).toBe(false);
    expect(onCopyAgent).not.toHaveBeenCalled();
  });

  test.each<AgentStatus>(['working', 'done', 'idle'])(
    'replaces a blocked agent row with the latest %s status',
    finalStatus => {
      const render = (status: AgentStatus) => {
        const agent: AgentInfo = {
          pane_id: 'pane-1',
          terminal_id: 'terminal-1',
          workspace_id: 'space-a',
          tab_id: 'tab-1',
          focused: false,
          agent: 'codex',
          agent_status: status,
          // Herdr status events do not need a new pane/output revision.
          revision: 1,
        };
        return (
          <HerdScreen
            {...props({
              queues: [{ ...queue([workspace('space-a')]), agents: [agent] }],
              agents: [
                {
                  hostId: 'host-1',
                  hostLabel: 'Host 1',
                  agent,
                  workspaceLabel: 'space-a',
                  tabLabel: 'tab-1',
                  primaryLabel: 'space-a',
                },
              ],
            })}
          />
        );
      };
      act(() => {
        renderer = create(render('working'));
      });
      for (const status of ['blocked', finalStatus] as AgentStatus[]) {
        act(() => renderer.update(render(status)));
        const label = status.charAt(0).toUpperCase() + status.slice(1);
        expect(rowStatusLabels(renderer.root)).toEqual([label]);
        expect(
          renderer.root.findAll(node => String(node.type) === 'Pressable' &&
            node.props.accessibilityLabel?.startsWith('herd.openAgentTerminal'),
          ).map(node => node.props.accessibilityLabel),
        ).toEqual([`herd.openAgentTerminal, ${label}`]);
      }
    },
  );

  test('a WorkspaceRail tap selects locally, focuses once, and does not open a terminal', async () => {
    const calls: string[] = [];
    let finishFocus: (() => void) | undefined;
    const onWorkspaceFilterChange = jest.fn(() => calls.push('filter'));
    const onSelectWorkspace = jest.fn(() => calls.push('select'));
    const onFocusWorkspace = jest.fn(() => {
      calls.push('focus');
      return new Promise<void>(resolve => {
        finishFocus = resolve;
      });
    });
    const onOpenTerminal = jest.fn();
    const onOpenSpace = jest.fn();
    act(() => {
      renderer = create(
        <HerdScreen
          {...props({
            onWorkspaceFilterChange,
            onSelectWorkspace,
            onFocusWorkspace,
            onOpenTerminal,
            onOpenSpace,
          })}
        />,
      );
    });

    await act(() =>
      findHost(renderer.root, 'WorkspaceRail').props.onSelect('space-b'),
    );

    expect(calls).toEqual(['filter', 'select', 'focus']);
    expect(onWorkspaceFilterChange).toHaveBeenCalledWith('host-1', 'space-b');
    expect(onSelectWorkspace).toHaveBeenCalledWith('host-1', 'space-b');
    expect(onFocusWorkspace).toHaveBeenCalledTimes(1);
    expect(onFocusWorkspace).toHaveBeenCalledWith('host-1', 'space-b');
    expect(onOpenTerminal).not.toHaveBeenCalled();
    expect(onOpenSpace).not.toHaveBeenCalled();

    await act(async () => {
      finishFocus?.();
      await Promise.resolve();
    });
  });

  test('All Spaces only clears the local workspace filter', () => {
    const onWorkspaceFilterChange = jest.fn();
    const onSelectWorkspace = jest.fn();
    const onFocusWorkspace = jest.fn().mockResolvedValue(undefined);
    const onOpenTerminal = jest.fn();
    const onOpenSpace = jest.fn();
    act(() => {
      renderer = create(
        <HerdScreen
          {...props({
            onWorkspaceFilterChange,
            onSelectWorkspace,
            onFocusWorkspace,
            onOpenTerminal,
            onOpenSpace,
          })}
        />,
      );
    });

    act(() => {
      findHost(renderer.root, 'WorkspaceRail').props.onSelect(null);
    });

    expect(onWorkspaceFilterChange).toHaveBeenCalledTimes(1);
    expect(onWorkspaceFilterChange).toHaveBeenCalledWith('host-1', null);
    expect(onSelectWorkspace).not.toHaveBeenCalled();
    expect(onFocusWorkspace).not.toHaveBeenCalled();
    expect(onOpenTerminal).not.toHaveBeenCalled();
    expect(onOpenSpace).not.toHaveBeenCalled();
  });

  test('accepts the Rust-projected single-workspace selection without echoing it', () => {
    const onSelectWorkspace = jest.fn();
    const onFocusWorkspace = jest.fn().mockResolvedValue(undefined);
    const onWorkspaceFilterChange = jest.fn();
    act(() => {
      renderer = create(
        <HerdScreen
          {...props({
            queues: [queue([workspace('only-space', true)])],
            workspaceFilterId: 'only-space',
            onSelectWorkspace,
            onFocusWorkspace,
            onWorkspaceFilterChange,
          })}
        />,
      );
    });

    expect(onWorkspaceFilterChange).not.toHaveBeenCalled();
    expect(onSelectWorkspace).not.toHaveBeenCalled();
    expect(onFocusWorkspace).not.toHaveBeenCalled();
  });

  test('a server-originated focus projection does not echo a focus command', () => {
    const onFocusWorkspace = jest.fn().mockResolvedValue(undefined);
    const initial = props({ onFocusWorkspace });
    act(() => {
      renderer = create(<HerdScreen {...initial} />);
    });
    act(() => {
      renderer.update(
        <HerdScreen
          {...initial}
          queues={[queue([workspace('space-a'), workspace('space-b', true)])]}
          workspaceFilterId="space-b"
        />,
      );
    });

    expect(onFocusWorkspace).not.toHaveBeenCalled();
  });

  test('focus failure uses the existing Herdr command error presentation', async () => {
    const onFocusWorkspace = jest
      .fn()
      .mockRejectedValue(new Error('focus denied'));
    act(() => {
      renderer = create(<HerdScreen {...props({ onFocusWorkspace })} />);
    });

    await act(async () => {
      findHost(renderer.root, 'WorkspaceRail').props.onSelect('space-b');
      await Promise.resolve();
    });

    expect(findHost(renderer.root, 'AppAlertPopup').props).toEqual(
      expect.objectContaining({
        message: 'Error: focus denied',
        title: 'herd.commandFailed',
        visible: true,
      }),
    );
  });

  test('Run keeps the single command field and submits its configured command', async () => {
    const onLaunchTab = jest.fn().mockResolvedValue(undefined);
    act(() => {
      renderer = create(<HerdScreen {...props({ onLaunchTab })} />);
    });

    const runButton = renderer.root.find(
      node =>
        String(node.type) === 'Button' &&
        node.props.accessibilityLabel === 'herd.runCommand' &&
        node.props.className.includes('px-4'),
    );
    await act(() => runButton.props.onPress());

    const commandInput = renderer.root.find(
      node =>
        String(node.type) === 'Input' &&
        node.props.placeholder === 'herd.commandPlaceholder',
    );
    expect(commandInput.props.value).toBe('codex');
    expect(
      renderer.root.findAll(
        node =>
          String(node.type) === 'Button' &&
          ['claude', 'codex', 'opencode'].includes(
            node.props.accessibilityLabel,
          ),
      ),
    ).toHaveLength(0);

    const submitButton = renderer.root.find(
      node =>
        String(node.type) === 'Button' &&
        node.props.accessibilityLabel === 'herd.runCommand' &&
        node.props.className.includes('size-12'),
    );
    await act(async () => submitButton.props.onPress());

    expect(onLaunchTab).toHaveBeenCalledWith('host-1', 'space-a', '', {
      type: 'command',
      command: 'codex',
    });
  });

  test('Open forwards the selected workspace intent', async () => {
    const onOpenSpace = jest.fn().mockResolvedValue(undefined);
    act(() => {
      renderer = create(<HerdScreen {...props({ onOpenSpace })} />);
    });

    const openButton = renderer.root.find(
      node =>
        String(node.type) === 'Button' &&
        node.props.accessibilityLabel === 'herd.openSpace',
    );
    await act(async () => openButton.props.onPress());

    expect(onOpenSpace).toHaveBeenCalledWith('host-1', 'space-a');
  });
});
