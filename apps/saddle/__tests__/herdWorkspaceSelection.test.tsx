import { Platform } from 'react-native';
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
import type { HerdrClient } from '../src/services/HerdrClient';
import { appQueryClient } from '../src/services/appQueryClient';
import { discoverRemoteGitRepository, gitStatusQueryOptions, gitSummaryQueryOptions, loadRemoteGitStatus, remoteConnectionRequest } from '../src/services/remoteGitQueries';

const mockStorage = new Map<string, string>();
jest.mock('../src/services/appStorage', () => ({
  appStorage: {
    multiGet: async (keys: string[]) => keys.map(key => [key, mockStorage.get(key) ?? null]),
    setItem: async (key: string, value: string) => { mockStorage.set(key, value); },
  },
}));
jest.mock('lucide-react-native/icons/mail', () => 'Mail');
jest.mock('lucide-react-native/icons/pencil', () => 'Pencil');
jest.mock('lucide-react-native/icons/info', () => 'Info');
jest.mock('lucide-react-native/icons/wifi-off', () => 'WifiOff');
jest.mock('lucide-react-native/icons/arrow-up', () => 'ArrowUp');
jest.mock('lucide-react-native/icons/chevron-down', () => 'ChevronDown');
jest.mock('lucide-react-native/icons/check', () => 'Check');
jest.mock('lucide-react-native/icons/folder', () => 'Folder');
jest.mock('lucide-react-native/icons/trash-2', () => 'Trash');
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
    renderItem: (item: { item: unknown; index: number }) => unknown;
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
          listProps.renderItem({ item, index }),
        ),
      ),
    );
  },
  KeyboardAvoidingView: 'KeyboardAvoidingView',
  Modal: 'Modal',
  PanResponder: { create: (handlers: unknown) => ({ panHandlers: handlers }) },
  useWindowDimensions: () => ({ width: 400, fontScale: 1 }),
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
  useTranslation: () => ({ t: (key: string, values?: { agent?: string; count?: number; duration?: string; host?: string; tab?: string }) =>
    key === 'herd.newAgentInFolder' ? `New ${values?.agent} in this folder…` :
    key === 'launcher.machine' ? `New session or add pane on ${values?.host}` : key === 'herd.confirmCloseTab' ? `${values?.tab} on ${values?.host}` : key === 'hosts.lastSeen'
    ? `Last seen ${values?.duration} ago` : key === 'herd.gitChanges'
    ? `${values?.count} changed` : key === 'herd.gitClean' ? 'clean' : key }),
}));
jest.mock('@/src/herdQueue', () => jest.requireActual('../src/herdQueue'));
jest.mock(
  '@/src/lib/herdTabSwipeActions',
  () => jest.requireActual('../src/lib/herdTabSwipeActions'),
);
jest.mock('@/src/lib/motion', () => ({ DEFAULT_SPRING_CONFIG: {} }));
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
        surfaceRaised: '#eee',
        warning: '#a60',
        text: '#000',
        textSecondary: '#333',
        textTertiary: '#666',
      },
    }),
  }),
);
jest.mock('../src/components/app-ui', () => ({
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
jest.mock('../src/components/ResourceEditorSheet', () => ({
  ResourceEditorField: 'ResourceEditorField',
  ResourceEditorSheet: 'ResourceEditorSheet',
}));
jest.mock('../src/components/RailItemButton', () => ({
  RailItemButton: 'RailItemButton',
  RailAction: { Rename: 'rename', Close: 'close' },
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
    connected: true,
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
    agentCommand: 'codex',
    onCreateWorkspace: jest.fn(),
    onAddPane: jest.fn(),
    onRenameSpace: jest.fn(),
    onCloseSpace: jest.fn(),
    onCloseTab: jest.fn(),
    onRefresh: jest.fn(),
    onOpenTerminal: jest.fn(),
    onOpenFiles: jest.fn(),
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

describe('Herd feed and new sessions', () => {
  let renderer: ReactTestRenderer;

  afterEach(() => {
    act(() => renderer?.unmount());
    mockStorage.clear();
  });

  function openPicker() {
    act(() => { renderer.root.findByProps({ testID: 'herd-new-session' }).props.onPress(); });
  }

  async function openLauncher() {
    openPicker();
    await act(async () => { renderer.root.findByProps({ testID: 'launcher-new-session' }).props.onPress(); });
  }

  function remoteHost() {
    return {
      execute: jest.fn().mockResolvedValue('saddle-agent:codex\nsaddle-probe-complete'),
      listDirectory: jest.fn(async (directory?: string) => {
        const path = directory ?? '/home/dev';
        return {
          path,
          entries: [
            { name: 'src', kind: 'directory', path: path + '/src' },
            { name: 'README', kind: 'file', path: path + '/README' },
          ],
        };
      }),
    };
  }

  const button = (accessibilityLabel: string) => renderer.root.findByProps({ accessibilityLabel });
  const choice = () => renderer.root.findByProps({ testID: 'launcher-agent' }).props.accessibilityValue.text;

  test('the connected host strip opens the launcher on tap and reveals profile settings on swipe', () => {
    const host = { id: 'profile', name: 'Host 1' };
    const onEditHost = jest.fn();
    const screenProps = props({
      queues: [{ ...queue([workspace('space', true)]), profileId: host.id }],
      savedHosts: [host], onEditHost,
    });
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    const strip = renderer.root.findByProps({ testID: 'herd-new-session' });
    expect(strip.findByProps({ children: host.name })).toBeDefined();
    expect(strip.props.onLongPress).toBeUndefined();
    const bar = strip.parent!.parent!.parent!;
    expect(bar.findAllByProps({ accessibilityLabel: 'hosts.edit' })).toHaveLength(0);
    act(() => { bar.props.onPanResponderRelease(null, { dx: -60, vx: 0 }); });
    expect(onEditHost).not.toHaveBeenCalled();
    act(() => { button('hosts.edit').props.onPress(); });
    expect(bar.findAllByProps({ accessibilityLabel: 'hosts.edit' })).toHaveLength(0);
    expect(onEditHost).toHaveBeenCalledWith(host);
    expect(strip.props.accessibilityActions).toEqual([{ name: 'edit-host', label: 'hosts.edit' }]);
    act(() => { strip.props.onAccessibilityAction({ nativeEvent: { actionName: 'edit-host' } }); });
    expect(onEditHost).toHaveBeenCalledTimes(2);
    expect(renderer.root.findAllByProps({ testID: 'launcher-agent' })).toHaveLength(0);
    openPicker();
    expect(button('launcher.title')).toBeDefined();
  });

  test('only an empty space has a remove control, and adding a pane cancels a pending removal', async () => {
    const busy = { ...workspace('busy'), pane_count: 2 };
    const scratch = workspace('scratch');
    const screen = props({ queues: [queue([busy, scratch])] });
    act(() => { renderer = create(<HerdScreen {...screen} />); });
    openPicker();
    const columns = () => renderer.root.findAllByProps({ testID: 'launcher-delete-column' });
    expect(columns()).toHaveLength(2);
    expect(columns()[0].findAllByProps({ accessibilityLabel: 'launcher.removeEmpty' })).toHaveLength(0);
    act(() => { button('launcher.removeEmpty').props.onPress(); });
    const stale = button('common.remove').props.onPress;
    expect(screen.onCloseSpace).not.toHaveBeenCalled();
    act(() => { renderer.update(<HerdScreen {...screen} queues={[queue([busy, { ...scratch, pane_count: 1 }])]} />); });
    expect(columns()).toHaveLength(2);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'launcher.removeEmpty' })).toHaveLength(0);
    await act(async () => stale());
    expect(screen.onCloseSpace).not.toHaveBeenCalled();
    act(() => { renderer.update(<HerdScreen {...screen} />); });
    act(() => { button('launcher.removeEmpty').props.onPress(); });
    await act(async () => button('common.remove').props.onPress());
    expect(screen.onCloseSpace).toHaveBeenCalledWith('host-1', 'scratch');
    expect(screen.onCloseSpace).toHaveBeenCalledTimes(1);
  });

  test('the machine picker starts a pane in that space without browsing folders', async () => {
    const remote = remoteHost();
    const screenProps = props({ getLauncherRemote: () => remote });
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    openPicker();
    await act(async () => { renderer.root.findAllByProps({ testID: 'launcher-add-pane' })[1].props.onPress(); });
    expect(remote.listDirectory).not.toHaveBeenCalled();
    await act(async () => button('launcher.startHere').props.onPress());
    expect(screenProps.onAddPane).toHaveBeenCalledWith('host-1', 'space-b', 'codex');
    expect(screenProps.onCreateWorkspace).not.toHaveBeenCalled();
  });

  test('iOS finishes dismissing the launcher before navigating to an added pane', async () => {
    const original = Platform.OS;
    Platform.OS = 'ios';
    try {
      const screenProps = props({ getLauncherRemote: () => remoteHost() });
      act(() => { renderer = create(<HerdScreen {...screenProps} />); });
      openPicker();
      await act(async () => { renderer.root.findAllByProps({ testID: 'launcher-add-pane' })[1].props.onPress(); });
      const sheet = renderer.root.find(node => String(node.type) === 'Modal' && node.props.visible);
      await act(async () => button('launcher.startHere').props.onPress());
      expect(sheet.props.visible).toBe(false);
      expect(screenProps.onAddPane).not.toHaveBeenCalled();
      await act(async () => { sheet.props.onDismiss(); });
      expect(screenProps.onAddPane).toHaveBeenCalledWith('host-1', 'space-b', 'codex');
      expect(screenProps.onAddPane).toHaveBeenCalledTimes(1);
    } finally {
      Platform.OS = original;
    }
  });

  test('iOS dismisses the launcher before opening a shell in the selected remote folder', async () => {
    const original = Platform.OS;
    Platform.OS = 'ios';
    try {
      const remote = remoteHost();
      const screenProps = props({ getLauncherRemote: () => remote });
      act(() => { renderer = create(<HerdScreen {...screenProps} />); });
      await openLauncher();
      await act(async () => button('src').props.onPress());
      act(() => { button('launcher.choose').props.onPress(); });
      await act(async () => button('launcher.shell').props.onPress());
      const sheet = renderer.root.find(node => String(node.type) === 'Modal' && node.props.visible);
      await act(async () => button('launcher.startHere').props.onPress());
      expect(sheet.props.visible).toBe(false);
      expect(screenProps.onCreateWorkspace).not.toHaveBeenCalled();
      await act(async () => { sheet.props.onDismiss(); });
      expect(screenProps.onCreateWorkspace).toHaveBeenCalledWith('host-1', '/home/dev/src', 'shell');
      expect(screenProps.onCreateWorkspace).toHaveBeenCalledTimes(1);
      expect(screenProps.onAddPane).not.toHaveBeenCalled();
    } finally {
      Platform.OS = original;
    }
  });

  test('long pressing a space renames it by ID', async () => {
    const screenProps = multiTray();
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    act(() => { renderer.root.findAllByProps({ accessibilityLabel: 'herd.spaceOnHost' })[0].props.onLongPress(); });
    act(() => { button('herd.spaceName').props.onChangeText('  Review  '); });
    await act(async () => renderer.root.findByProps({ title: 'herd.editSpace' }).props.onSave());
    expect(screenProps.onRenameSpace).toHaveBeenCalledWith('host-1', 'space-a', 'Review');
  });

  test('a collapsed space exposes editing and confirmed closing without a long press', async () => {
    const screen = multiTray();
    act(() => { renderer = create(<HerdScreen {...screen} />); });
    const header = () => renderer.root.findAllByProps({ accessibilityLabel: 'herd.spaceOnHost' })[0];
    const invoke = (actionName: string) => {
      act(() => { header().props.onAccessibilityAction({ nativeEvent: { actionName } }); });
    };
    act(() => { header().props.onPress(); });
    expect(header().props.accessibilityActions).toEqual([
      { name: 'edit-space', label: 'herd.editSpace' },
      { name: 'close-space', label: 'herd.closeSpace' },
    ]);
    invoke('edit-space');
    expect(button('herd.spaceName').props.value).toBe('space-a');
    act(() => { renderer.root.findByProps({ title: 'herd.editSpace' }).props.onClose(); });
    expect(header().props.accessibilityState.expanded).toBe(false);
    invoke('close-space');
    expect(screen.onCloseSpace).not.toHaveBeenCalled();
    await act(async () => renderer.root.findByProps({ title: 'herd.closeWorkspaceTitle' }).props.onSave());
    expect(screen.onCloseSpace).toHaveBeenCalledWith('host-1', 'space-a');
  });

  test('collapse preserves header spacing and closing requires confirmation on the selected space', async () => {
    const screen = multiTray();
    act(() => { renderer = create(<HerdScreen {...screen} />); });
    const header = () => renderer.root.findAllByProps({ accessibilityLabel: 'herd.spaceOnHost' })[0];
    const spacing = () => [header().parent?.props.className, header().props.className, buttonForSpace().props.className];
    const buttonForSpace = () => renderer.root.findAllByProps({ accessibilityLabel: 'herd.addPaneTo' })[0];
    const before = spacing();
    act(() => { header().props.onPress(); });
    expect(header().props.accessibilityState.expanded).toBe(false);
    expect(spacing()).toEqual(before);
    const confirm = () => renderer.root.findByProps({ title: 'herd.closeWorkspaceTitle' });
    for (const cancel of [true, false]) {
      act(() => { header().props.onLongPress(); });
      act(() => { button('herd.closeSpace').props.onPress(); });
      expect(screen.onCloseSpace).not.toHaveBeenCalled();
      expect(confirm().props.destructive).toBe(true);
      await act(async () => cancel ? confirm().props.onClose() : confirm().props.onSave());
    }
    expect(screen.onCloseSpace).toHaveBeenCalledTimes(1);
    expect(screen.onCloseSpace).toHaveBeenCalledWith('host-1', 'space-a');
    expect(screen.onRenameSpace).not.toHaveBeenCalled();
  });

  test('the launcher keeps shell first and groups undetected agents last in catalog order', async () => {
    const remote = remoteHost();
    remote.execute.mockResolvedValue('saddle-agent:pi\nsaddle-agent:claude\nsaddle-probe-complete');
    const screen = props({ getLauncherRemote: () => remote });
    act(() => { renderer = create(<HerdScreen {...screen} />); });
    await openLauncher();
    act(() => { button('launcher.choose').props.onPress(); });
    const rows = button('launcher.shell').parent!.findAll(node => String(node.type) === 'Button');
    expect(rows.map(row => row.props.accessibilityLabel)).toEqual([
      'launcher.shell', 'Claude Code', 'Pi', 'Codex', 'OpenCode', 'Antigravity',
    ]);
    await act(async () => button('Pi').props.onPress());
    expect(choice()).toBe('Pi');
  });

  test('New session opens remote folders and changing agents preserves the directory', async () => {
    const remote = remoteHost();
    const screenProps = props({ getLauncherRemote: () => remote });
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    await openLauncher();
    expect(choice()).toBe('Codex');
    expect(renderer.root.find(node => String(node.type) === 'Modal' && node.props.visible).findAllByProps({ children: 'space-a' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'herd.openSpace' })).toHaveLength(0);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'README' })).toHaveLength(0);
    await act(async () => button('src').props.onPress());
    expect(remote.listDirectory).toHaveBeenLastCalledWith('/home/dev/src');
    await act(async () => button('launcher.up').props.onPress());
    expect(remote.listDirectory).toHaveBeenLastCalledWith('/home/dev');
    await act(async () => button('src').props.onPress());
    act(() => { button('launcher.choose').props.onPress(); });
    await act(async () => button('Claude Code').props.onPress());
    expect(remote.execute).toHaveBeenCalledTimes(2);
    expect(choice()).toBe('Claude Code');
    await act(async () => button('launcher.startHere').props.onPress());
    expect(screenProps.onCreateWorkspace).toHaveBeenCalledWith('host-1', '/home/dev/src', 'claude');
    await openLauncher();
    expect(choice()).toBe('Claude Code');
    expect(remote.execute).toHaveBeenCalledTimes(2);
  });

  test('an unreadable directory prevents launch until retry, even when probing agents fails', async () => {
    const remote = remoteHost();
    remote.execute.mockRejectedValue(new Error('no login shell'));
    remote.listDirectory.mockRejectedValueOnce(new Error('offline'));
    const screenProps = props({ getLauncherRemote: () => remote });
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    await openLauncher();
    expect(button('launcher.startHere').props.disabled).toBe(true);
    const retry = renderer.root.find(node => String(node.type) === 'Button' &&
      node.findAllByProps({ children: 'launcher.retry' }).length > 0);
    await act(async () => retry.props.onPress());
    expect(choice()).toBe('launcher.shell');
    expect(button('launcher.startHere').props.disabled).toBe(false);
    const start = button('launcher.startHere').props.onPress;
    await act(async () => { await Promise.all([start(), start()]); });
    expect(screenProps.onCreateWorkspace).toHaveBeenCalledTimes(1);
    expect(screenProps.onCreateWorkspace).toHaveBeenCalledWith('host-1', '/home/dev', 'shell');
  });

  test('disconnecting the chosen machine dismisses the launcher without switching hosts', async () => {
    const remote = remoteHost();
    const screenProps = props({ getLauncherRemote: () => remote });
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    await openLauncher();
    act(() => renderer.update(<HerdScreen {...screenProps} queues={[{ ...queue([]), id: 'other' }]} />));
    expect(renderer.root.findAllByProps({ testID: 'launcher-agent' })).toHaveLength(0);
    expect(screenProps.onCreateWorkspace).not.toHaveBeenCalled();
  });

  test('a saved agent outlives the per-machine detection results', async () => {
    const remote = remoteHost();
    const screenProps = props({ getLauncherRemote: () => remote });
    const stale = Date.now() - 8 * 24 * 60 * 60 * 1000;
    mockStorage.set('whip.launcher.v1.choice.host-1', 'pi');
    mockStorage.set('whip.launcher.v1.agents.host-1', JSON.stringify({ agents: ['pi'], time: stale }));
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    await openLauncher();
    expect(choice()).toBe('Pi');
    expect(remote.execute).toHaveBeenCalledTimes(1);
    expect(renderer.root.findByProps({ children: 'launcher.missing' })).toBeDefined();
    act(() => renderer.update(<HerdScreen {...screenProps} queues={[{ ...screenProps.queues[0], id: 'other' }]} />));
    await openLauncher();
    expect(choice()).toBe('Codex');
    expect(remote.execute).toHaveBeenCalledTimes(2);
  });

  test('empty spaces are hidden but the machine retains its launcher', () => {
    const screen = props({ queues: [queue([workspace('scratch')])] });
    act(() => { renderer = create(<HerdScreen {...screen} />); });
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'herd.spaceOnHost' })).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'herd-no-spaces' }).props.children).toBe('herd.noSpaces');
    expect(button('New session or add pane on Host 1')).toBeDefined();
    act(() => { button('herd.searchAgents').props.onChangeText('scratch'); });
    expect(findHost(renderer.root, 'FlatList').props.data).toEqual([]);
  });

  test('no empty machine hint until a snapshot is available', async () => {
    await act(async () => { renderer = create(<HerdScreen {...props()} queues={[{ ...queue([]), running: false }]} />); });
    expect(renderer.root.findAllByProps({ testID: 'herd-no-spaces' })).toHaveLength(0);
  });

  test('an offline feed cannot open a launcher', () => {
    act(() => { renderer = create(<HerdScreen {...props()} queues={[{ ...queue([]), connected: false }]} />); });
    expect(renderer.root.findAllByProps({ testID: 'herd-new-session' })).toHaveLength(0);
    expect(renderer.root.findByProps({ accessibilityLabel: 'status.disconnected' }).props.children).toBe('—');
  });

  test('reconnecting replaces stale RTT with a ticking age, leaving the other launcher available', () => {
    jest.useFakeTimers();
    try {
      const healthy = queue([]);
      const offline = { ...healthy, id: 'session-2', profileId: 'profile-2', label: 'Orchard',
        connected: false, pending: 'reconnecting' as const, lastActivityMs: Date.now() - 75 * 60_000 };
      const samples = new Map([[offline.id, {
        latencyMs: 47, latencyHistory: [], lastSuccessMs: Date.now() - 59 * 60_000,
      }]]);
      const render = (host: HerdHostQueue) => <HerdScreen {...props({
        queues: [healthy, host], telemetry: samples, savedHosts: [{ id: 'profile-2', name: 'Orchard' }],
      })} />;
      act(() => { renderer = create(render(offline)); });
      expect(renderer.root.findAllByProps({ testID: 'herd-new-session' })).toHaveLength(1);
      const tintedHeaders = () => renderer.root.findAll(node => node.props.style?.backgroundColor === '#a60');
      expect(tintedHeaders()).toHaveLength(1);
      expect(renderer.root.findAllByProps({ children: 'status.reconnecting' })).toHaveLength(0);
      const timer = tintedHeaders()[0].parent!.findByProps({ children: 'Last seen 59m ago' });
      expect(timer.props.accessibilityLabel).toBe('status.reconnecting, Last seen 59m ago');
      expect(renderer.root.findAllByProps({ accessibilityLabel: 'hosts.connectTo' })).toHaveLength(0);
      expect(renderer.root.findAllByType('Svg' as never)).toHaveLength(0);
      act(() => jest.advanceTimersByTime(60_000));
      expect(renderer.root.findByProps({ children: 'Last seen 1h 00m ago' })).toBeDefined();
      act(() => renderer.update(render({ ...offline, connected: true, pending: undefined })));
      expect(renderer.root.findAllByProps({ testID: 'herd-new-session' })).toHaveLength(2);
      expect(tintedHeaders()).toHaveLength(0);
      expect(renderer.root.findAllByProps({ children: 'Last seen 1h 00m ago' })).toHaveLength(0);
      expect(renderer.root.findAllByType('Svg' as never)).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  test('outages are shaded without a second baseline or a disconnected endpoint', () => {
    const host = queue([]);
    const latencyHistory = [42, 46, null, 45, 43, null].map((latencyMs, index) => ({
      timestampMs: index * 1000, latencyMs,
    }));
    act(() => { renderer = create(<HerdScreen {...props({
      queues: [host], savedHosts: [{ id: host.id, name: host.label }],
      telemetry: new Map([[host.id, { latencyMs: 43, latencyHistory, lastSuccessMs: 4000 }]]),
    })} />); });
    const graph = findHost(renderer.root, 'Svg');
    expect(graph.findAllByType('Rect' as never)).toHaveLength(2);
    expect(graph.findAllByType('Line' as never)).toHaveLength(1);
    expect(graph.findAllByType('Circle' as never)).toHaveLength(0);
  });

  test('the server bar keeps its height with latency, a timer or a Connect button', () => {
    const host = queue([]);
    const render = (current: HerdHostQueue) => <HerdScreen {...props({
      queues: [current], savedHosts: [{ id: host.id, name: host.label }],
      onConnectSavedHost: jest.fn(),
      telemetry: new Map([[host.id, { latencyMs: 47, latencyHistory: [], lastSuccessMs: Date.now() }]]),
    })} />;
    act(() => { renderer = create(render(host)); });
    const height = renderer.root.findByProps({ testID: 'herd-new-session' }).parent!.props.style.height;
    const offlineBar = () => button(host.label).parent!;
    expect(height).toBe(48);
    act(() => renderer.update(render({ ...host, connected: false, pending: 'reconnecting' })));
    expect(offlineBar().props.style.height).toBe(height);
    act(() => renderer.update(render({ ...host, connected: false })));
    expect(offlineBar().findByProps({ accessibilityLabel: 'hosts.connectTo' })).toBeDefined();
    expect(offlineBar().props.style.height).toBe(height);
  });

  test('a narrow machine header makes room for the host name next to Connect', () => {
    const host = { id: 'other', name: 'Build', lastConnectedAt: new Date(Date.now() - 83 * 60_000).toISOString() };
    const screen = props({ queues: [], savedHosts: [host], onConnectSavedHost: jest.fn() });
    act(() => { renderer = create(<HerdScreen {...screen} sidebarWidth={280} />); });
    const bar = button('hosts.connectTo').parent!.parent!;
    expect(bar.findByProps({ children: 'Build' })).toBeDefined();
    expect(bar.findByProps({ children: '1h 23m' }).props.accessibilityLabel).toBe('Last seen 1h 23m ago');
    expect(bar.props.style.height).toBe(48);
  });

  test('an offline host without a snapshot offers reconnect and keeps saved hosts accessible', () => {
    const onConnectSavedHost = jest.fn();
    const cached = { ...queue([]), connected: false, running: false };
    const host = { id: cached.id, name: cached.label, lastConnectedAt: 'invalid' };
    const onEditHost = jest.fn();
    const screenProps = props({ queues: [cached], onConnectSavedHost, onEditHost,
      savedHosts: [host, { id: 'other', name: 'Other', lastConnectedAt: new Date().toISOString() }] });
    act(() => { renderer = create(<HerdScreen {...screenProps} />); });
    expect(screenProps.onCheckHerdr).not.toHaveBeenCalled();
    const connect = renderer.root.findAllByProps({ accessibilityLabel: 'hosts.connectTo' });
    expect(connect).toHaveLength(2);
    for (const action of connect) {
      expect(action.findByProps({ as: 'ChevronRight' })).toBeDefined();
      expect(action.parent!.parent!.props.style.height).toBe(48);
      expect(action.parent!.parent!.findByProps({ as: 'WifiOff' })).toBeDefined();
    }
    expect(renderer.root.findAllByProps({ testID: 'herd-no-spaces' })).toHaveLength(0);
    act(() => { button(host.name).props.onPress(); });
    expect(onEditHost).not.toHaveBeenCalled();
    expect(onConnectSavedHost).toHaveBeenCalledWith(host);
    const savedBar = button('Other').parent!.parent!.parent!;
    act(() => { savedBar.props.onPanResponderRelease(null, { dx: -60, vx: 0 }); });
    act(() => { button('hosts.edit').props.onPress(); });
    expect(onEditHost).toHaveBeenCalledWith(expect.objectContaining({ id: 'other' }));
    act(() => { connect[0].props.onPress(); });
    expect(onConnectSavedHost).toHaveBeenCalledWith(host);
    act(() => { button('Other').props.onPress(); });
    expect(onConnectSavedHost).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'other' }));
  });

  test('machine headers and jumps retain creation order across reconnects and attention changes', () => {
    const oldest = { id: 'profile-z', name: 'Orchard', createdAt: '2025-01-01' };
    const newer = { id: 'profile-a', name: 'Build', createdAt: '2025-02-01' };
    const sameDay = { id: 'profile-b', name: 'Atlas', createdAt: newer.createdAt };
    const orchard = { ...queue([]), id: 'session-3', profileId: oldest.id, label: oldest.name };
    const build = { ...queue([]), id: 'session-2', profileId: newer.id, label: newer.name };
    const atlas = { ...queue([]), id: 'session-1', profileId: sameDay.id, label: sameDay.name };
    const unsaved = { ...queue([]), id: 'session-0', label: 'Guest' };
    const render = (queues: HerdHostQueue[], savedHosts: typeof oldest[], status: AgentStatus) => {
      const row = agentTray().agents[0];
      const agents = [{ ...row, hostId: atlas.id, hostLabel: atlas.label, agent: { ...row.agent, agent_status: status } }];
      return <HerdScreen {...props({ queues, savedHosts, agents })} />;
    };
    const expectOrder = () => {
      const labels = ['Orchard', 'Build', 'Atlas', 'Guest'];
      const headers = findHost(renderer.root, 'FlatList').findAllByProps({ accessibilityRole: 'header' });
      expect(headers.map(header => header.props.children)).toEqual(labels);
      const jumps = renderer.root.findByProps({ testID: 'spaces-navigation' })
        .findAll(node => node.props.accessibilityLabel?.startsWith('Jump to '))
        .map(node => node.props.accessibilityLabel)
        .filter(label => !label.includes(' · '));
      expect(jumps).toEqual(labels.map(label => `Jump to ${label}`));
    };
    act(() => { renderer = create(render([atlas, unsaved, build], [sameDay, newer, oldest], 'blocked')); });
    expectOrder();
    const reconnecting = { ...orchard, connected: false, pending: 'reconnecting' as const };
    act(() => renderer.update(render([build, atlas, unsaved, reconnecting], [newer, sameDay, oldest], 'idle')));
    expectOrder();
    const recent = { ...oldest, lastConnectedAt: '2026-01-01' };
    act(() => renderer.update(render([atlas, orchard, build, unsaved], [recent, sameDay, newer], 'blocked')));
    expectOrder();
  });

  test('search stays tucked as the viewport settles, until the user moves the list', () => {
    const scrollToOffset = jest.fn();
    act(() => {
      renderer = create(<HerdScreen {...props()} />, {
        createNodeMock: element => element.type === 'FlatList' ? { scrollToOffset } : null,
      });
    });
    const list = () => findHost(renderer.root, 'FlatList').props;
    const resize = (height: number) => {
      act(() => { list().onLayout({ nativeEvent: { layout: { height } } }); });
      act(() => { list().onContentSizeChange(400, list().contentContainerStyle.minHeight); });
    };
    resize(700);
    expect(scrollToOffset).toHaveBeenCalledTimes(1);
    resize(740);
    expect(scrollToOffset).toHaveBeenCalledTimes(2);
    expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 60, animated: false });
    // New rows must not hide a search bar that an accessibility service revealed.
    act(() => { list().onContentSizeChange(400, 1200); });
    expect(scrollToOffset).toHaveBeenCalledTimes(2);
    act(() => { list().onScrollBeginDrag(); });
    resize(780);
    expect(scrollToOffset).toHaveBeenCalledTimes(2);
  });

  test('search is tucked again until the list reports that it moved', () => {
    jest.useFakeTimers();
    try {
      const scrollToOffset = jest.fn();
      const mount = () => {
        act(() => {
          renderer = create(<HerdScreen {...props()} />, {
            createNodeMock: element => element.type === 'FlatList' ? { scrollToOffset } : null,
          });
        });
        act(() => { list().onLayout({ nativeEvent: { layout: { height: 700 } } }); });
        scrollToOffset.mockClear();
        act(() => { list().onContentSizeChange(400, 760); });
      };
      const list = () => findHost(renderer.root, 'FlatList').props;
      const scrolled = (y: number) => act(() => { list().onScroll({ nativeEvent: { contentOffset: { y } } }); });
      const wait = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });

      mount();
      scrolled(0);
      expect(scrollToOffset).toHaveBeenCalledTimes(1);
      wait(100);
      expect(scrollToOffset).toHaveBeenCalledTimes(3);
      scrolled(59.8);
      wait(5000);
      expect(scrollToOffset).toHaveBeenCalledTimes(3);
      act(() => renderer.unmount());

      // A drag wins over a pending retry.
      mount();
      scrolled(0);
      act(() => { list().onScrollBeginDrag(); });
      wait(5000);
      expect(scrollToOffset).toHaveBeenCalledTimes(1);
      act(() => renderer.unmount());

      // A list that never moves is left alone in the end.
      mount();
      scrolled(0);
      wait(60000);
      const attempts = scrollToOffset.mock.calls.length;
      expect(attempts).toBeLessThanOrEqual(40);
      wait(60000);
      expect(scrollToOffset).toHaveBeenCalledTimes(attempts);
    } finally {
      jest.useRealTimers();
    }
  });

  test('host actions jump without claiming to filter the list', () => {
    const screenProps = props({
      queues: [
        { ...queue([workspace('space-a', true)]), id: 'host-1', label: 'Cherusci' },
        { ...queue([workspace('space-b', true)]), id: 'host-2', label: 'Orchard' },
      ],
    });
    act(() => {
      renderer = create(<HerdScreen {...screenProps} />);
    });
    const jump = button('Jump to Orchard');
    expect(jump.props.accessibilityState).toBeUndefined();
    act(() => { jump.props.onPress(); });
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

  function multiTray(overrides: Record<string, unknown> = {}) {
    const screen = agentTray(overrides);
    const first = screen.agents[0];
    screen.agents = [first, {
      ...first, tabLabel: 'tab-2',
      agent: { ...first.agent, pane_id: 'pane-2', tab_id: 'tab-2', terminal_id: 'terminal-2' },
    }];
    return screen;
  }

  test('single spaces precede grouped spaces and react to pane changes without changing shape for search', () => {
    const screen = multiTray();
    const first = screen.agents[0];
    const single = { ...first, workspaceLabel: 'space-b',
      agent: { ...first.agent, pane_id: 'b1', workspace_id: 'space-b', terminal_id: 'b1', tab_id: 'b1' } };
    const view = (agents: typeof screen.agents) => <HerdScreen {...screen} agents={agents} />;
    act(() => { renderer = create(view([...screen.agents, single])); });
    const headers = () => renderer.root.findAllByProps({ accessibilityLabel: 'herd.spaceOnHost' });
    expect(feedAgents(renderer.root)).toEqual([single, ...screen.agents]);
    expect(headers()).toHaveLength(1);
    act(() => { button('herd.searchAgents').props.onChangeText('tab-2'); });
    expect(headers()).toHaveLength(1);
    expect(feedAgents(renderer.root)).toEqual([screen.agents[1]]);
    act(() => { button('herd.searchAgents').props.onChangeText(''); });
    const keys = () => findHost(renderer.root, 'FlatList').props.data.map(({ key }: { key: string }) => key);
    expect(new Set(keys()).size).toBe(keys().length);
    act(() => renderer.update(view(screen.agents)));
    swipe(-100);
    expect(closeButton()).toBeDefined();
    act(() => renderer.update(view([first, single])));
    expect(closeButton()).toBeUndefined();
    expect(headers()).toHaveLength(0);
    const rows = renderer.root.findAll(node => String(node.type) === 'AnimatedView' && node.props.onPanResponderGrant);
    expect(rows[1].props.style[1].borderTopWidth).toBe(0);
    swipe(-150);
    act(() => renderer.update(view(screen.agents)));
    expect(closeButton()).toBeUndefined();
    expect(headers()).toHaveLength(1);
  });

  test('text jumps expand blocked panes and only Settings stays outside the scrollable shortcuts', () => {
    const screen = multiTray({ onOpenSettings: jest.fn(), onOpenBrowser: jest.fn(), queues: [queue([])] });
    screen.agents[0].agent.agent_status = 'blocked';
    act(() => { renderer = create(<HerdScreen {...screen} />); });
    act(() => { button('herd.spaceOnHost').props.onPress(); });
    expect(feedAgents(renderer.root)).toHaveLength(0);
    act(() => { button('Jump to Needs you · 1').props.onPress(); });
    expect(feedAgents(renderer.root)).toEqual(screen.agents);
    const bar = renderer.root.findByProps({ testID: 'spaces-navigation' });
    expect(bar.props.horizontal).toBe(true);
    expect(bar.findAllByProps({ accessibilityLabel: 'settings.title' })).toHaveLength(0);
    expect(button('settings.title').parent).toBe(bar.parent);
    expect(bar.findAllByType('Icon' as never)).toHaveLength(1);
    act(() => { bar.findByProps({ accessibilityLabel: 'terminal.openBrowser' }).props.onPress(); });
    expect(screen.onOpenBrowser).toHaveBeenCalledTimes(1);
    act(() => { button('settings.title').props.onPress(); });
    expect(screen.onOpenSettings).toHaveBeenCalledTimes(1);
  });

  test('only multi-pane headers directly below a machine center their controls through folding and filtering', () => {
    const tray = multiTray();
    const second = tray.agents.map(item => ({ ...item, hostId: 'other', hostLabel: 'Orchard' }));
    const nextSpace = tray.agents.map(item => ({
      ...item, workspaceLabel: 'space-b',
      agent: { ...item.agent, workspace_id: 'space-b', pane_id: 'b-' + item.agent.pane_id },
    }));
    const spaces = [workspace('empty'), workspace('space-a'), workspace('space-b')];
    const screen = props({
      queues: [queue(spaces), { ...queue(spaces), id: 'other', label: 'Orchard', connected: false }],
      agents: [...tray.agents, ...nextSpace, ...second],
    });
    act(() => { renderer = create(<HerdScreen {...screen} />); });
    const titles = () => renderer.root.findAllByProps({ accessibilityLabel: 'herd.spaceOnHost' });
    const checkMargins = () => {
      expect(titles()).toHaveLength(3);
      for (const [index, title] of titles().entries()) {
        expect(title.parent!.props.className).not.toMatch(/mt-/);
        const row = title.find(node => node.props.style?.minHeight !== undefined);
        expect(row.props.className).toContain(index === 1 ? 'items-end' : 'items-center');
        const add = title.parent!.findAllByProps({ accessibilityLabel: 'herd.addPaneTo' })[0];
        if (add) expect(add.props.className).toContain(index === 1 ? 'justify-end' : 'justify-center');
        expect(row.props.style.minHeight).toBeGreaterThanOrEqual(48);
      }
    };
    checkMargins();
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'herd.addPaneTo' })).toHaveLength(2);
    act(() => { titles()[0].props.onPress(); });
    checkMargins();
    act(() => { button('herd.searchAgents').props.onChangeText('tab-1'); });
    checkMargins();
  });

  test('all server bars stick after folding and filtering', () => {
    const tray = multiTray();
    const first = tray.agents[0];
    const second = { ...first, hostId: 'host-2', hostLabel: 'Orchard', tabLabel: 'Second task' };
    const screen = props({
      queues: [queue([]), { ...queue([]), id: second.hostId, label: second.hostLabel, connected: false }],
      savedHosts: [{ id: 'other', name: 'Other' }],
      agents: [...tray.agents, second],
    });
    act(() => { renderer = create(<HerdScreen {...screen} />); });
    const sticky = () => findHost(renderer.root, 'FlatList').props.stickyHeaderIndices;
    // Search occupies index zero. The first server has two panes, the second one.
    const machineInsets = () => ['Orchard', 'Other'].map(label => button(label).parent!.parent!.parent!.props.style.paddingTop);
    expect(machineInsets()).toEqual([16, 16]);
    expect(sticky()).toEqual([1, 5, 7]);
    act(() => { renderer.root.findAllByProps({ accessibilityLabel: 'herd.spaceOnHost' })[0].props.onPress(); });
    expect(sticky()).toEqual([1, 3, 5]);
    expect(machineInsets()).toEqual([16, 16]);
    act(() => { button('herd.searchAgents').props.onChangeText('Second task'); });
    expect(feedAgents(renderer.root)).toEqual([second]);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Jump to All · 1' })).toHaveLength(0);
    expect(button('Jump to Offline · 1')).toBeDefined();
    expect(button('herd.searchAgents').props.placeholder).toBe('herd.searchAgents');
    expect(button('herd.openAgentTerminal, Offline, last known Idle')).toBeDefined();
    expect(sticky()).toEqual([1]);
    act(() => { button('herd.searchAgents').props.onChangeText('no matches'); });
    expect(sticky()).toEqual([]);
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'Jump to Orchard' })).toHaveLength(0);
  });

  test('a shell omits its unknown state from the row and its accessible name', () => {
    const tray = agentTray();
    const item = tray.agents[0];
    const shell = { ...item.agent, agent: undefined, agent_status: 'unknown' as const };
    const renderShell = (agent: AgentInfo) => (
      <HerdScreen {...tray} agents={[{ ...item, control: undefined, agent }]} />
    );
    act(() => { renderer = create(renderShell(shell)); });
    expect(rowStatusLabels(renderer.root)).toEqual([]);
    expect(renderer.root.findByProps({ accessibilityLabel: 'herd.openAgentTerminal' })).toBeDefined();

    act(() => renderer.update(renderShell({ ...shell, agent_status: 'idle' })));
    expect(rowStatusLabels(renderer.root)).toEqual(['Idle']);
  });

  test('disconnected cached rows still open, with destructive actions restored only on reconnect', () => {
    const tray = agentTray();
    const row = () => renderer.root.find(node => String(node.type) === 'Pressable'
      && node.props.accessibilityLabel?.startsWith('herd.openAgentTerminal'));
    const disconnected = { ...tray.queues[0], connected: false };
    act(() => { renderer = create(<HerdScreen {...tray} queues={[disconnected]} />); });
    expect(row().props.onLongPress).toBeUndefined();
    expect(row().props.accessibilityActions).toBeUndefined();
    expect(renderer.root.findAllByProps({ accessibilityLabel: 'herd.spaceOnHost' })).toHaveLength(0);
    act(() => { row().props.onPress(); });
    expect(tray.onOpenTerminal).toHaveBeenCalledWith('host-1', tray.agents[0].agent);
    act(() => renderer.update(<HerdScreen {...tray} />));
    expect(row().props.onLongPress).toEqual(expect.any(Function));
    expect(row().props.accessibilityActions.map(({ name }: { name: string }) => name))
      .toEqual(['agent-actions', 'open-files', 'add-pane', 'edit-space', 'close-space', 'close-tab']);
  });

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


  function menuRow(label: string) {
    return renderer.root.findByType(AgentActionsPopup).find(node =>
      String(node.type) === 'Pressable' && node.props.accessibilityLabel === label);
  }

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
    'the last card leaves an 8-unit minimum gap respecting a %i-pixel safe area',
    bottom => {
      const insets = { top: 0, right: 0, bottom, left: 0 };
      jest.mocked(useSafeAreaInsets).mockReturnValueOnce(insets);
      const screenProps = agentTray();
      act(() => {
        renderer = create(<HerdScreen {...screenProps} />);
      });

      const list = findHost(renderer.root, 'FlatList');
      expect(renderer.root.findAllByProps({ accessibilityLabel: 'hosts.add' })).toHaveLength(0);
      expect(list.props.contentContainerStyle?.paddingBottom).toBe(Math.max(bottom, 8));
      const lastCard = renderer.root.findAll(
        node => String(node.type) === 'Pressable' && node.props.accessibilityLabel?.startsWith('herd.openAgentTerminal'),
      ).at(-1)!;
      act(() => { lastCard.props.onPress(); });
      expect(screenProps.onOpenTerminal).toHaveBeenCalledWith(
        'host-1',
        screenProps.agents[0].agent,
      );
    },
  );

  function swipeRow() {
    return renderer.root.findAll(node => String(node.type) === 'AnimatedView' && node.props.onPanResponderGrant)[0];
  }

  function swipe(dx: number, vx = 0) {
    const row = swipeRow();
    act(() => {
      row.props.onPanResponderGrant();
      row.props.onPanResponderMove(null, { dx });
      row.props.onPanResponderRelease(null, { dx, vx });
    });
  }

  function closeButton() {
    return renderer.root.findAllByProps({ accessibilityLabel: 'session.closeTab' })[0];
  }

  function closePrompt() {
    return renderer.root.findAllByProps({ confirmLabel: 'common.close' })[0];
  }

  test.each(['swipe', 'accessibility'])('single-pane %s adds to the named space and keeps Close guarded', async mode => {
    const remote = remoteHost();
    const tray = agentTray({ getLauncherRemote: () => remote });
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    const row = renderer.root.findByProps({ testID: 'herd-single-space-a' });
    if (mode === 'swipe') {
      swipe(-150);
      expect(closeButton()).toBeDefined();
      await act(async () => button('herd.addPaneTo').props.onPress());
      expect(closeButton()).toBeUndefined();
    } else {
      await act(async () => row.props.onAccessibilityAction({ nativeEvent: { actionName: 'add-pane' } }));
    }
    expect(remote.listDirectory).not.toHaveBeenCalled();
    await act(async () => button('launcher.startHere').props.onPress());
    expect(tray.onAddPane).toHaveBeenCalledWith('host-1', 'space-a', 'codex');
    expect(tray.onCloseTab).not.toHaveBeenCalled();
  });

  test.each(['codex', undefined])('direct Close space confirms before closing a single %s pane', async agent => {
    const tray = agentTray();
    const item = tray.agents[0];
    const row = { ...item, control: undefined, agent: { ...item.agent, agent } };
    act(() => { renderer = create(<HerdScreen {...tray} agents={[row]} />); });
    openAgentMenu();
    expect(menuRow('herd.closeSpace').findByProps({ as: 'Trash' })).toBeDefined();
    act(() => { menuRow('herd.closeSpace').props.onPress(); });
    expect(tray.onCloseSpace).not.toHaveBeenCalled();
    expect(renderer.root.findByType(AgentActionsPopup).props.visible).toBe(false);
    const confirmation = renderer.root.findByProps({ title: 'herd.closeWorkspaceTitle' });
    expect(confirmation.props.destructive).toBe(true);
    expect(confirmation.findByProps({ children: 'herd.closeSpaceCopy' })).toBeDefined();
    await act(async () => { await confirmation.props.onSave(); });
    expect(tray.onCloseSpace).toHaveBeenCalledTimes(1);
    expect(tray.onCloseSpace).toHaveBeenCalledWith('host-1', 'space-a');
    expect(tray.onCloseTab).not.toHaveBeenCalled();
  });

  test('a moved pane cannot redirect Close space to a different workspace', () => {
    const tray = agentTray();
    const item = tray.agents[0];
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    openAgentMenu();
    const moved = { ...item, agent: { ...item.agent, workspace_id: 'elsewhere' } };
    act(() => renderer.update(<HerdScreen {...tray} agents={[moved]} queues={[queue([workspace('elsewhere')])]} />));
    expect(renderer.root.findByType(AgentActionsPopup).props.visible).toBe(false);
    expect(tray.onCloseSpace).not.toHaveBeenCalled();
  });

  test('disconnecting the selected machine cancels a direct space closure', () => {
    const tray = agentTray();
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    openAgentMenu();
    act(() => { menuRow('herd.closeSpace').props.onPress(); });
    const disconnected = { ...tray.queues[0], connected: false };
    act(() => renderer.update(<HerdScreen {...tray} queues={[disconnected]} />));
    expect(renderer.root.findAllByProps({ title: 'herd.closeWorkspaceTitle' })).toHaveLength(0);
    expect(renderer.root.findByProps({ testID: 'herd-single-space-a' }).props.onLongPress).toBeUndefined();
    act(() => renderer.update(<HerdScreen {...tray} />));
    expect(renderer.root.findAllByProps({ title: 'herd.closeWorkspaceTitle' })).toHaveLength(0);
    expect(tray.onCloseSpace).not.toHaveBeenCalled();
  });

  test('grouped panes keep Close space on the shared header only', () => {
    const tray = multiTray();
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    const row = renderer.root.findAll(node => String(node.type) === 'Pressable' &&
      node.props.accessibilityLabel?.startsWith('herd.openAgentTerminal'))[0];
    act(() => { row.props.onLongPress(); });
    const popup = renderer.root.findByType(AgentActionsPopup);
    expect(popup.props.visible).toBe(true);
    expect(popup.props.onCloseSpace).toBeUndefined();
    act(() => { popup.props.onClose(); });
    act(() => { button('herd.spaceOnHost').props.onLongPress(); });
    expect(button('herd.closeSpace').findByProps({ as: 'Trash' })).toBeDefined();
    act(() => { button('herd.closeSpace').props.onPress(); });
    expect(renderer.root.findByProps({ title: 'herd.closeWorkspaceTitle' }).props.destructive).toBe(true);
    expect(tray.onCloseSpace).not.toHaveBeenCalled();
  });

  test('long pressing a single pane exposes space editing and guarded space closing', () => {
    const tray = agentTray();
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    openAgentMenu();
    act(() => { menuRow('herd.editSpace').props.onPress(); });
    expect(button('herd.spaceName').props.value).toBe('space-a');
    act(() => { button('herd.closeSpace').props.onPress(); });
    expect(renderer.root.findByProps({ title: 'herd.closeWorkspaceTitle' }).props.destructive).toBe(true);
    expect(tray.onCloseSpace).not.toHaveBeenCalled();
  });

  test('iOS dismisses shell actions before editing a single-pane space with a different working directory', () => {
    const original = Platform.OS;
    Platform.OS = 'ios';
    try {
      const tray = agentTray();
      const item = tray.agents[0];
      const shell = { ...item, control: undefined, agent: { ...item.agent, agent: undefined, cwd: '/srv/project' } };
      act(() => { renderer = create(<HerdScreen {...tray} agents={[shell]} />); });
      const row = renderer.root.findByProps({ testID: 'herd-single-space-a' });
      expect(row.findByProps({ children: 'space-a' })).toBeDefined();
      act(() => { row.props.onLongPress(); });
      const sheet = renderer.root.find(node => String(node.type) === 'Modal' && node.props.visible);
      act(() => { menuRow('herd.editSpace').props.onPress(); });
      expect(sheet.props.visible).toBe(false);
      expect(renderer.root.findAllByProps({ title: 'herd.editSpace' })).toHaveLength(0);
      act(() => { sheet.props.onDismiss(); });
      expect(button('herd.spaceName').props.value).toBe('space-a');
    } finally {
      Platform.OS = original;
    }
  });

  test('the red backing fills the curved edge only during a swipe without enlarging Close', () => {
    act(() => { renderer = create(<HerdScreen {...agentTray()} />); });
    swipe(-100);
    const action = closeButton().parent!;
    const backing = action.parent!;
    const radius: number = swipeRow().props.style[0].borderTopRightRadius;
    const actionWidth: number = action.props.style.width;
    expect(radius).toBeGreaterThan(0);
    const addWidth: number = button('herd.addPaneTo').parent!.props.style.width;
    expect(actionWidth).toBe(addWidth);
    expect(backing.props.style.width).toBe(actionWidth + addWidth + radius);
    swipe(90);
    expect(backing.props.style.width).toBe(0);
  });

  test('a swiped first row only extends the backing beneath its rounded top corner', () => {
    const tray = agentTray();
    const item = tray.agents[0];
    const second = { ...item, agent: { ...item.agent, terminal_id: 'second', pane_id: 'second', tab_id: 'tab-2' } };
    act(() => { renderer = create(<HerdScreen {...tray} agents={[item, second]} />); });
    const rows = renderer.root.findAll(node => String(node.type) === 'AnimatedView' && node.props.onPanResponderGrant);
    act(() => { rows[0].props.onPanResponderRelease(null, { dx: -100, vx: 0 }); });
    const backing = closeButton().parent!.parent!;
    const radius = rows[0].props.style[0].borderTopRightRadius;
    const fills = backing.findAll(node => node.props.className?.includes('bg-destructive'));
    expect(fills.map(fill => fill.props.style)).toEqual([{ left: radius }, { width: radius, height: radius }]);
    expect(fills[1].props.className).toContain('top-0');
  });

  test('a fling or full swipe only reveals Close until an idle tab is explicitly closed', async () => {
    const tray = agentTray();
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    swipe(-40);
    expect(closeButton()).toBeUndefined();
    swipe(-24, -0.8);
    expect(closeButton()).toBeTruthy();
    expect(closeButton().parent!.parent!.props.accessibilityElementsHidden).toBe(false);
    expect(closeButton().parent!.findByProps({ as: 'Trash' })).toBeTruthy();
    swipe(80);
    expect(closeButton()).toBeUndefined();
    swipe(-500);
    expect(tray.onCloseTab).not.toHaveBeenCalled();
    await act(async () => { closeButton().props.onPress(); });
    expect(closePrompt()).toBeUndefined();
    expect(tray.onCloseTab).toHaveBeenCalledTimes(1);
    expect(tray.onCloseTab).toHaveBeenCalledWith('host-1', 'tab-1');
  });

  test('an interrupted gesture or a tap on a revealed row dismisses Close', () => {
    const tray = agentTray();
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    swipe(-100);
    act(() => { swipeRow().props.onPanResponderTerminate(); });
    expect(closeButton()).toBeUndefined();
    swipe(-100);
    act(() => { swipeRow().findByProps({ accessibilityRole: 'button' }).props.onPress(); });
    expect(closeButton()).toBeUndefined();
    expect(tray.onOpenTerminal).not.toHaveBeenCalled();
    expect(tray.onCloseTab).not.toHaveBeenCalled();
  });

  test.each(['working', 'blocked'] as const)('closing a %s tab needs confirmation by touch or accessibility', async status => {
    const tray = agentTray();
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    swipe(-100);
    const item = tray.agents[0];
    const agents = [{ ...item, agent: { ...item.agent, agent_status: status } }];
    act(() => renderer.update(<HerdScreen {...tray} agents={agents} />));
    act(() => { closeButton().props.onPress(); });
    expect(closePrompt().props.title).toBe('tab-1 on Host 1');
    act(() => { closePrompt().props.onCancel(); });
    expect(closePrompt()).toBeUndefined();
    expect(closeButton()).toBeUndefined();
    const row = swipeRow().findByProps({ accessibilityRole: 'button' });
    act(() => { row.props.onAccessibilityAction({ nativeEvent: { actionName: 'close-tab' } }); });
    expect(tray.onCloseTab).not.toHaveBeenCalled();
    await act(async () => closePrompt().props.onConfirm());
    expect(tray.onCloseTab).toHaveBeenCalledTimes(1);
    expect(tray.onCloseTab).toHaveBeenCalledWith('host-1', 'tab-1');
  });

  test('a busy sibling pane protects its tab and disconnect cancels the request', () => {
    const tray = agentTray();
    const item = tray.agents[0];
    const agents = [item, { ...item, agent: {
      ...item.agent, terminal_id: 'other', pane_id: 'other', agent_status: 'blocked' as const,
    } }];
    act(() => { renderer = create(<HerdScreen {...tray} agents={agents} />); });
    const idle = renderer.root.find(node => node.props.onAccessibilityAction && node.props.accessibilityLabel.endsWith('Idle'));
    act(() => { idle.props.onAccessibilityAction({ nativeEvent: { actionName: 'close-tab' } }); });
    expect(closePrompt().props.visible).toBe(true);
    const queues = tray.queues.map(host => ({ ...host, connected: false }));
    act(() => renderer.update(<HerdScreen {...tray} agents={agents} queues={queues} />));
    expect(closePrompt()).toBeUndefined();
    act(() => renderer.update(<HerdScreen {...tray} agents={agents} />));
    expect(closePrompt()).toBeUndefined();
    expect(tray.onCloseTab).not.toHaveBeenCalled();
  });

  test('sidebar highlights only the selected host and pane as selection changes', () => {
    const tray = agentTray();
    const view = (selectedHostId: string, selectedPaneId: string) => (
      <HerdScreen {...tray} sidebarWidth={280} selectedHostId={selectedHostId} selectedPaneId={selectedPaneId} />
    );
    act(() => { renderer = create(view('other', 'pane-1')); });
    const row = renderer.root.findByProps({ testID: 'herd-single-space-a' });
    expect(row.props.accessibilityState?.selected).toBeFalsy();
    act(() => renderer.update(view('host-1', 'pane-1')));
    expect(row.props.accessibilityState.selected).toBe(true);
    act(() => renderer.update(view('host-1', 'pane-2')));
    expect(row.props.accessibilityState?.selected).toBeFalsy();
  });

  test('two panes sharing a terminal have distinct rows and open exactly the tapped pane', () => {
    const tray = agentTray();
    const first = {
      ...tray.agents[0], paneLabel: '1/2',
      agent: { ...tray.agents[0].agent, agent_status: 'blocked' as const },
    };
    const second = { ...first, paneLabel: '2/2', agent: { ...first.agent, pane_id: 'second' } };
    act(() => { renderer = create(<HerdScreen {...tray} agents={[first, second]}
      selectedHostId="host-1" selectedPaneId="second" />); });
    const list = findHost(renderer.root, 'FlatList').props.data as { kind: string; key: string }[];
    expect(new Set(list.filter(row => row.kind === 'agent').map(row => row.key)).size).toBe(2);
    expect(button('Jump to Needs you · 1')).toBeDefined();
    const target = renderer.root.findByProps({ children: 'tab-1 · 2/2' });
    const row = renderer.root.find(node => String(node.type) === 'Pressable' &&
      node.props.accessibilityRole === 'button' && node.findAll(child => child === target).length > 0);
    expect(renderer.root.findAll(node => !!node.props.accessibilityState?.selected)).toEqual([row]);
    act(() => { row.props.onPress(); });
    expect(tray.onOpenTerminal).toHaveBeenCalledWith('host-1', second.agent);
  });

  test('Needs you counts one verified lifetime across aliases and keeps other machines distinct', () => {
    const tray = multiTray();
    const [first, second] = tray.agents.map(item => ({
      ...item, logicalTerminalId: 'core:one',
      agent: { ...item.agent, agent_status: 'blocked' as const },
    }));
    const view = (logicalTerminalId: string) =>
      <HerdScreen {...tray} agents={[first, { ...second, logicalTerminalId }]} />;
    act(() => { renderer = create(view('core:one')); });
    expect(button('Jump to Needs you · 1')).toBeDefined();
    act(() => renderer.update(view('core:two')));
    expect(button('Jump to Needs you · 2')).toBeDefined();
    const tab = renderer.root.findByProps({ children: 'tab-2' });
    const row = renderer.root.find(node => String(node.type) === 'Pressable' &&
      node.props.accessibilityRole === 'button' && node.findAll(child => child === tab).length > 0);
    act(() => { row.props.onPress(); });
    expect(tray.onOpenTerminal).toHaveBeenCalledWith('host-1', second.agent, 'core:two');
  });

  test('delegates are individually visible, searchable and counted with their own pane status', () => {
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
    const directory = () => renderer.root.findAll(node => String(node.type) === 'Pressable'
      && node.props.accessibilityState?.expanded !== undefined && node.props.accessibilityLabel === 'herd.spaceOnHost'
      && node.props.accessibilityState?.disabled === false)[0];
    expect(list()).toEqual([parent, child, grandchild]);
    expect(rowStatusLabels(renderer.root)).toEqual(['Idle', 'Blocked', 'Unknown']);
    act(() => { directory().props.onPress(); });
    expect(list()).toEqual([]);
    expect(directory().props.accessibilityState.expanded).toBe(false);
    expect(directory().findAll(node => node.props.children === 'herd.directoryBlocked').length).toBeGreaterThan(0);
    act(() => { renderer.root.find(node => String(node.type) === 'TextInput' && node.props.accessibilityLabel === 'herd.searchAgents').props.onChangeText(parent.tabLabel); });
    expect(list()).toEqual([parent, child, grandchild]);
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

  test('a forwarded pane stays usable under its disconnected owner without exposing gateway file or launch actions', async () => {
    const onSetAgentPinned = jest.fn().mockResolvedValue(undefined);
    const tray = agentTray({ onSetAgentPinned, getLauncherRemote: () => remoteHost() });
    const local = tray.agents[0];
    const forwarded = {
      ...local, hostLabel: 'Build', workspaceLabel: 'space-b', corePinned: false,
      route: { ownerSessionId: 'owner', ownerPaneId: 'pane-1', viaLabel: local.hostLabel },
      agent: { ...local.agent, pane_id: 'via-pane', terminal_id: 'lab/t1', workspace_id: 'space-b',
        tab_id: 'via-tab', agent_status: 'blocked' as const },
    };
    const owner = { ...queue([]), id: 'owner', label: 'Build', connected: false };
    act(() => { renderer = create(<HerdScreen {...tray} queues={[...tray.queues, owner]} agents={[local, forwarded]}
      selectedHostId="owner" selectedPaneId="pane-1" />); });
    const list = findHost(renderer.root, 'FlatList');
    expect(list.props.data).toMatchObject([
      { label: 'Host 1' }, { item: local }, { label: 'Build' }, { item: forwarded },
    ]);
    expect(button('Jump to Needs you · 1')).toBeDefined();
    const row = renderer.root.findByProps({ testID: 'herd-single-space-b' });
    expect(row.props.accessibilityState.selected).toBe(true);
    expect(row.props.accessibilityLabel).toContain('herd.viaHost');
    expect(row.props.accessibilityActions.map((action: { name: string }) => action.name))
      .toEqual(['agent-actions', 'close-tab']);
    act(() => {
      row.props.onAccessibilityAction({ nativeEvent: { actionName: 'open-files' } });
      row.props.onPress();
    });
    expect(tray.onOpenFiles).not.toHaveBeenCalled();
    expect(tray.onOpenTerminal).toHaveBeenCalledWith(local.hostId, forwarded.agent);
    act(() => { row.props.onLongPress(); });
    const menu = renderer.root.findByType(AgentActionsPopup);
    expect(menu.props.onCopy).toBeUndefined();
    await act(async () => menu.props.onPinChange(true));
    expect(onSetAgentPinned).toHaveBeenCalledWith(local.hostId, 'lab/t1', true);
    act(() => { menu.props.onClose(); });
    openPicker();
    const choices = renderer.root.findAllByProps({ testID: 'launcher-add-pane' });
    expect(choices).toHaveLength(1);
    await act(async () => choices[0].props.onPress());
    await act(async () => button('launcher.startHere').props.onPress());
    expect(tray.onAddPane).toHaveBeenCalledWith(local.hostId, 'space-a', 'codex');
  });

  test('pinned shortcuts survive folding, respect search and share one attention count with the original pane', () => {
    const tray = multiTray();
    const [first, second] = tray.agents;
    const pinned = { ...second, corePinned: true };
    const view = (row: HerdQueueAgent) => <HerdScreen {...tray} agents={[first, row]} />;
    act(() => { renderer = create(view(pinned)); });
    const feed = findHost(renderer.root, 'FlatList');
    expect(feed.props.data[0].item).toBe(pinned);
    expect(feed.props.stickyHeaderIndices).toEqual([2]);
    expect(feedAgents(renderer.root)).toEqual([pinned, first, pinned]);
    const keys = feed.props.data.map(({ key }: { key: string }) => key);
    expect(new Set(keys).size).toBe(keys.length);
    const shortcut = button('herd.openPinnedTerminal, Idle');
    expect(shortcut.findByProps({ children: 'Host 1:space-a' })).toBeDefined();
    expect(feed.findAllByProps({ children: 'space-a' })).toHaveLength(3);
    expect(feed.findAllByProps({ as: 'Pin' })).toHaveLength(2);
    act(() => { shortcut.props.onPress(); });
    expect(tray.onOpenTerminal).toHaveBeenCalledWith(pinned.hostId, pinned.agent);

    const blocked = { ...pinned, agent: { ...pinned.agent, agent_status: 'blocked' as const } };
    act(() => renderer.update(view(blocked)));
    expect(feed.findAllByProps({ as: 'Pin' })).toHaveLength(0);
    expect(button('Jump to Needs you · 1')).toBeDefined();
    act(() => { button('herd.spaceOnHost').props.onPress(); });
    expect(feedAgents(renderer.root)).toEqual([blocked]);
    act(() => { button('Jump to Needs you · 1').props.onPress(); });
    expect(feedAgents(renderer.root)).toEqual([blocked]);
    act(() => { button('herd.searchAgents').props.onChangeText('tab-1'); });
    expect(feedAgents(renderer.root)).toEqual([first]);
    act(() => { button('herd.searchAgents').props.onChangeText('Host 1:space-a'); });
    expect(feedAgents(renderer.root)).toEqual([blocked, blocked]);
    act(() => { button('herd.searchAgents').props.onChangeText(''); });
    act(() => { button('herd.spaceOnHost').props.onPress(); });
    act(() => renderer.update(view(second)));
    expect(feedAgents(renderer.root)).toEqual([first, second]);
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
    const pin = menu.find(node => String(node.type) === 'Switch' && node.props.accessibilityLabel === 'herd.pinAgent');
    await act(async () => pin.props.onCheckedChange(true));
    expect(onSetAgentPinned).toHaveBeenCalledWith('host-1', tray.agents[0].agent.terminal_id, true);
    await act(async () => menuRow('herd.markUnread').props.onPress());
    expect(onMarkAgentUnread).toHaveBeenCalledWith('host-1', tray.agents[0].agent.terminal_id);
  });

  test('long press opens the pane actions sheet with the pane title and source', () => {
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
    const labels = menu.findAll(node => String(node.type) === 'Text').map(node => node.props.children);
    expect(labels).toContain('tab-1');
    expect(labels).toContain('Codex · space-a · Host 1');
    expect(labels).not.toContain('herd.agentActions');
    expect(onOpenFiles).not.toHaveBeenCalled();
  });

  test('copies the latest session ID without duplicating or restarting the agent', () => {
    const tray = agentTray();
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    openAgentMenu();
    const menu = renderer.root.findByType(AgentActionsPopup);
    expect(menu.findAllByProps({ selectable: true })).toHaveLength(0);
    expect(menuRow('herd.sessionDetails').props.accessibilityState.expanded).toBe(false);
    act(() => { menuRow('herd.sessionDetails').props.onPress(); });
    expect(menuRow('herd.sessionDetails').props.accessibilityState.expanded).toBe(true);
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
    act(() => { menuRow('herd.sessionDetails').props.onPress(); });
    expect(menu.findAllByProps({ selectable: true })).toHaveLength(0);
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
      act(() => { menuRow('herd.sessionDetails').props.onPress(); });
      expect(menu.findByProps({ selectable: true }).props.children).toBe(value);
      expect(menu.findAll(node => String(node.type) === 'Text' &&
        node.props.children === (kind === 'id' ? 'herd.sessionId' : 'herd.sessionPath'))).toHaveLength(1);
      act(() => {
        menu.find(node => String(node.type) === 'Button' &&
          node.props.accessibilityLabel === 'herd.copySession').props.onPress();
      });
      expect(Clipboard.setString).toHaveBeenLastCalledWith(value);
      expect(menu.findAll(node => ['herd.restartAgent', 'New Pi in this folder…', 'herd.reverseControl']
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
      expect(menu.findAll(node => ['herd.restartAgent', 'herd.sessionDetails', 'herd.copySession']
        .includes(node.props.accessibilityLabel))).toHaveLength(0);
      expect(menuRow('New Codex in this folder…').props.disabled).toBe(false);
    },
  );

  test('supports pinning a Core shell without offering agent-only controls', () => {
    const tray = agentTray({ onSetAgentPinned: jest.fn(), onMarkAgentUnread: jest.fn() });
    tray.agents[0].corePinned = false;
    tray.agents[0].agent.agent = undefined;
    tray.agents[0].control = undefined;
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    openAgentMenu();
    const menu = renderer.root.findByType(AgentActionsPopup);
    const actions = menu.findAll(node => ['Switch', 'Pressable'].includes(String(node.type))
      && node.props.accessibilityLabel !== 'common.close');
    expect(actions.map(node => node.props.accessibilityLabel)).toEqual(['herd.pinPane', 'herd.editSpace', 'herd.closeSpace']);
  });

  test('a shell in a multi-pane space offers no empty actions sheet', () => {
    const tray = multiTray();
    for (const pane of tray.agents) {
      pane.agent.agent = undefined;
      pane.control = undefined;
    }
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    const rows = renderer.root.findAll(node => String(node.type) === 'Pressable'
      && node.props.accessibilityLabel?.startsWith('herd.openAgentTerminal'));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.props.onLongPress).toBeUndefined();
      const actions = row.props.accessibilityActions.map((action: { name: string }) => action.name);
      expect(actions).not.toContain('agent-actions');
      expect(actions).toContain('open-files');
      expect(actions).toContain('close-tab');
    }
  });

  test.each<AgentStatus>(['working', 'blocked'])('a %s agent requires confirmation before restarting', async status => {
    const onRestartAgent = jest.fn().mockResolvedValue(undefined);
    const tray = agentTray({ onRestartAgent });
    tray.agents[0].agent.agent_status = status;
    act(() => { renderer = create(<HerdScreen {...tray} />); });
    openAgentMenu();
    const restart = menuRow('herd.restartAgent');
    expect(restart.findByProps({ children: 'herd.restartAgent' })).toBeTruthy();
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
    'New agent prompts before creating with optional name %s',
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
      const copy = menuRow('New Codex in this folder…');
      expect(copy.findByProps({ children: 'New Codex in this folder…' })).toBeTruthy();
      act(() => {
        copy.props.onPress();
      });
      expect(onCopyAgent).not.toHaveBeenCalled();
      const prompt = renderer.root.find(
        node =>
          String(node.type) === 'ResourceEditorSheet' &&
          node.props.title === 'New Codex in this folder…',
      );
      expect(prompt.props.visible).toBe(true);
      expect(prompt.props.saveLabel).toBe('common.create');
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

  test('iOS waits for dismissal before starting a new agent in the current folder', () => {
    const original = Platform.OS;
    Platform.OS = 'ios';
    try {
      const tray = agentTray();
      tray.agents[0].agent.agent = 'claude';
      tray.agents[0].control = undefined;
      act(() => { renderer = create(<HerdScreen {...tray} />); });
      openAgentMenu();
      const sheet = renderer.root.findByType(AgentActionsPopup).find(node => String(node.type) === 'Modal');
      const editor = () => renderer.root.findAll(node =>
        String(node.type) === 'ResourceEditorSheet' && node.props.visible);
      act(() => { menuRow('New Claude Code in this folder…').props.onPress(); });
      expect(sheet.props.visible).toBe(false);
      expect(editor()).toHaveLength(0);
      act(() => { sheet.props.onDismiss(); });
      expect(editor()[0].props.title).toBe('New Claude Code in this folder…');
      expect(tray.onCopyAgent).not.toHaveBeenCalled();
    } finally {
      Platform.OS = original;
    }
  });

  test('cancelling the new agent name prompt creates nothing', () => {
    const onCopyAgent = jest.fn();
    act(() => {
      renderer = create(<HerdScreen {...agentTray({ onCopyAgent })} />);
    });
    openAgentMenu();
    const copy = menuRow('New Codex in this folder…');
    act(() => {
      copy.props.onPress();
    });
    const prompt = renderer.root.find(
      node =>
        String(node.type) === 'ResourceEditorSheet' &&
        node.props.title === 'New Codex in this folder…',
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
});
