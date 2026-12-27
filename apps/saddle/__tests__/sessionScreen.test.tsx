import { createRef, type ComponentProps } from 'react';
import { Linking, Modal, Platform, type View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { suppressAgentAlertsForPane } from '../src/services/alerts';
import { SessionScreen } from '../src/components/SessionScreen';
import { SessionExitGesture } from '../src/components/SessionExitGesture';
import { EdgeBackGesture } from '../src/components/EdgeBackGesture';
import { TerminalTabRail } from '../src/components/TerminalTabRail';
import { moveKeyboard, publishKeyboard, resetKeyboardController } from '../test-support/keyboardAnimation';
import { TerminalComposerStore } from '../src/lib/terminalComposerStore';
import { browserRegistry, connectedBrowserRuntimes } from '../src/browser/registry';
import { supportsBrowserControl } from '../src/browser/native';
import type { HerdrSnapshot, PaneInfo } from '../src/types';

jest.mock('react-native', () => ({
  View: 'View',
  useColorScheme: () => 'light',
  Modal: 'Modal',
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  ActivityIndicator: 'Spinner',
  AppState: {
    currentState: 'active',
    addEventListener: jest.fn((_event, listener) => {
      if (_event !== 'change') return { remove: jest.fn() };
      mockAppStateListeners.add(listener);
      return { remove: () => mockAppStateListeners.delete(listener) };
    }),
  },
  NativeModules: {},
  Platform: { OS: 'android', select: (options: Record<string, unknown>) => options.android },
  Linking: { openURL: jest.fn() },
}));
jest.mock('expo-modules-core', () => ({
  requireNativeViewManager: () => 'WhipTerminalInput',
}));
jest.mock('expo', () => ({
  requireNativeView: () => 'WhipTerminalInput',
}));
jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native-reanimated', () => require('../test-support/keyboardAnimation').reanimatedKeyboardMock);
jest.mock('react-native-saddle-ssh', () => ({
  ...require('./mockSaddleSsh').createMockWhipSshModule(),
}));
jest.mock('../src/services/alerts', () => ({ suppressAgentAlertsForPane: jest.fn() }));
jest.mock('lucide-react-native/icons/panel-left', () => 'PanelLeft');
jest.mock('lucide-react-native/icons/panel-left-close', () => 'PanelLeftClose');
jest.mock('lucide-react-native/icons/panels-top-left', () => 'PanelsTopLeft');
jest.mock('lucide-react-native/icons/chevron-left', () => ('ChevronLeft'));
jest.mock('lucide-react-native/icons/earth', () => ('Globe2'));
jest.mock('lucide-react-native/icons/pencil', () => ('Pencil'));
jest.mock('lucide-react-native/icons/plus', () => ('Plus'));
jest.mock('lucide-react-native/icons/square-terminal', () => ('SquareTerminal'));
jest.mock('lucide-react-native/icons/unplug', () => ('Unplug'));
jest.mock('lucide-react-native/icons/x', () => ('X'));
jest.mock('react-native-webview', () => 'WebView');
jest.mock('../src/browser/BrowserTunnelingSetting', () => ({
  BrowserTunnelingSetting: 'BrowserTunnelingSetting',
}));
jest.mock('../src/browser/native', () => ({
  supportsBrowserControl: jest.fn(() => false),
  supportsBrowserProxy: () => true,
  configureBrowserProxy: jest.fn(async () => undefined),
}));
const mockTunneledHosts = new Set<string>();
jest.mock('../src/browser/tunnelPreferences', () => ({
  browserTunnels: {
    load: jest.fn(async () => undefined),
    tunneling: (hostId: string) => mockTunneledHosts.has(hostId),
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('../src/components/app-ui', () => ({
  AnimatedAgentStatusGlyph: 'AgentGlyph',
  hapticPress: (fn: unknown) => fn,
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassSurface: 'GlassSurface',
  useAppGlassEnabled: () => false,
}));
jest.mock('../src/services/terminalAssets', () => ({ IOS_TERMINAL_ASSETS: null }));
jest.mock('../src/components/TerminalScreen', () => {
  const { createElement: element } = require('react');
  const { TerminalRendererHost } = require('../src/components/TerminalRendererHost');
  const noop = () => {};
  return {
    TerminalScreen: (props: ComponentProps<typeof import('../src/components/TerminalScreen').TerminalScreen>) => {
      return element('TerminalScreen', props,
        props.sidebarControl,
        props.sessionControls,
        element(TerminalRendererHost, {
          activeTarget: props.activeTarget, targets: props.targets,
          preferences: props.preferences, visible: props.visible,
          onInput: noop, onScroll: noop, onOfflineScroll: noop, onOfflineSnapshot: noop,
          onSearchResult: noop, onLinksScanned: noop, onOpenLink: noop, onPaste: noop,
          onBufferModeChange: noop, onVisualScrollState: noop, onProtocolStateChange: noop,
          onTitleChange: noop, onFontSizeChange: noop, onStatus: noop, onError: noop,
        }),
      );
    },
  };
});
const mockGithubDiscovery: ReturnType<typeof import('../src/hooks/useGithubRepository').useGithubRepository> = {
  status: 'inactive', repository: null, attempts: [], error: null,
  generation: undefined, retrying: false, retry: () => {},
};
jest.mock('../src/hooks/useGithubRepository', () => ({
  useGithubRepository: () => mockGithubDiscovery,
}));
jest.mock('../src/components/AppAlertPopup', () => ({
  AppAlertPopup: 'Alert',
}));
jest.mock('../src/components/AppBackground', () => ({
  AppBackground: 'AppBackground',
}));
jest.mock('../src/components/AttachmentPasteSheet', () => ({
  AttachmentPasteSheet: 'AttachmentSheet',
}));
jest.mock('../src/components/ResourceEditorSheet', () => ({
  ResourceEditorSheet: 'EditorSheet',
  ResourceEditorField: 'EditorField',
}));
jest.mock('../src/components/ui/button', () => ({ Button: 'Button' }));
jest.mock('../src/components/ui/input', () => ({ Input: 'Input' }));
jest.mock('../src/components/ui/switch', () => ({ Switch: 'Switch' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('../src/services/volumeKeys', () => ({
  addTerminalVolumeKeyListener: (listener: (key: 'up' | 'down') => void) => {
    mockVolumeKeyListeners.add(listener);
    return { remove: () => mockVolumeKeyListeners.delete(listener) };
  },
}));
jest.mock('../src/theme', () => ({
  useTheme: () => ({ colors: {} }),
  sessionTabGlassStyle: () => ({}),
  sessionTabStatusColor: () => '',
  statusColor: () => '',
}));

type Props = ComponentProps<typeof SessionScreen> & {
  client: NonNullable<ComponentProps<typeof SessionScreen>['client']>;
};
const mockVolumeKeyListeners = new Set<(key: 'up' | 'down') => void>();
const mockAppStateListeners = new Set<(state: string) => void>();
function setup(agent: string) {
  const pane: PaneInfo = {
    pane_id: 'pane-1',
    terminal_id: 'terminal-1',
    tab_id: 'tab-1',
    workspace_id: 'workspace-1',
    focused: true,
    revision: 1,
    agent,
    display_agent: agent,
    agent_status: 'idle',
    agent_session: {
      agent,
      source: `herdr:${agent}`,
      kind: 'id',
      value:
        agent === 'codex'
          ? '11111111-1111-4111-8111-111111111111'
          : 'ses_abc123',
    },
  };
  let snapshot = {
    server: { running: true },
    agents: [],
    panes: [pane],
    layouts: [],
    workspaces: [
      { workspace_id: 'workspace-1', active_tab_id: 'tab-1', focused: true },
    ],
    tabs: [{ workspace_id: 'workspace-1', tab_id: 'tab-1', focused: true }],
  } as unknown as HerdrSnapshot;
  const native = {
    runtimeId: 'runtime-1',
    runtimeIncarnation: 1,
    setViewedAgent: jest.fn(),
    sshShellDirectory: jest.fn(() => undefined),
    subscribeSshShellDirectory: jest.fn(() => () => {}),
    requestHerdrApi: jest.fn(async () => ({})),
    reverseControlSessions: () => [],
    reverseControlReply: jest.fn(),
    startBrowserProxy: jest.fn(async () => 9001),
    stopBrowserProxy: jest.fn(async () => undefined),
    startWebPreview: jest.fn(),
    stopPreview: jest.fn(),
    hostState: jest.fn(() => ({
      syncStatus: 'synced',
      freshness: 'fresh',
      snapshot,
    })),
  };
  const client = {
    native,
    activeNative: native,
    terminal: {
      registerInputRenderer: jest.fn(),
      updateInputRenderer: jest.fn(),
      detachInputRenderer: jest.fn(),
      releaseTerminalRenderer: jest.fn(),
      admission: jest.fn(),
      closeTerminalBridge: jest.fn(),
      detachTerminal: jest.fn(),
      isTerminalBridgeRetained: jest.fn(() => false),
    },
    snapshot: jest.fn(async () => snapshot),
  } as unknown as Props['client'];
  const terminal = {
    terminalId: pane.terminal_id,
    paneId: pane.pane_id,
    title: 'Agent',
    status: 'connected' as const,
    reconnectAttempt: 0,
  };
  const props: Props = {
    hostId: 'saved-host',
    hostSessionId: 'host-1',
    visible: true,
    snapshot,
    client,
    terminalState: {
      sessions: [terminal],
      activeTerminalId: terminal.terminalId,
    },
    terminalTargets: [
      { key: 'target', hostSessionId: 'host-1', client, session: terminal },
    ],
    terminalPreferences: { fullscreen: true, xtermCacheCapacity: 3 } as Props['terminalPreferences'],
    terminalControlUsage: {},
    terminalHistory: [],
    latencyMs: null,
    latencyWarningActive: false,
    onOpenPane: jest.fn(),
    onActivateTerminal: jest.fn(),
    onOpenSshShell: jest.fn(),
    onSelectSshShell: jest.fn(),
    onRenameSshShell: jest.fn(),
    onCloseTerminal: jest.fn(),
    onTerminalStatus: jest.fn(),
    onTerminalFontSizeChange: jest.fn(),
    onOpenFiles: jest.fn(),
    composerStore: new TerminalComposerStore(),
    onTerminalControlUse: jest.fn(),
    onTerminalHistoryEntry: jest.fn(),
    onInteraction: jest.fn(),
    onExit: jest.fn(),
  };
  return {
    injected: [] as string[],
    props,
    native,
    client,
    pane,
    setSnapshot: (next: HerdrSnapshot) => {
      snapshot = next;
    },
  };
}

let renderer: ReactTestRenderer;
const ui = (name: string) =>
  renderer.root.find(node => String(node.type) === name);
beforeEach(() => {
  Platform.OS = 'android';
  mockGithubDiscovery.status = 'inactive';
  mockGithubDiscovery.repository = null;
  resetKeyboardController();
  mockVolumeKeyListeners.clear();
  mockTunneledHosts.clear();
  jest.mocked(supportsBrowserControl).mockReturnValue(false);
  jest.mocked(Linking.openURL).mockReset().mockResolvedValue(undefined);
  jest.spyOn(console, 'info').mockImplementation(() => {});
});

test.each(['android', 'ios'] as const)('GitHub button opens the active repository through the OS on %s', async platform => {
  Platform.OS = platform;
  const host = setup('codex');
  const repository = { directory: '/repo', nameWithOwner: 'owner/repo', url: 'https://github.com/owner/repo' };
  mockGithubDiscovery.status = 'found';
  mockGithubDiscovery.repository = repository;
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  await act(async () => { ui('TerminalScreen').props.onRequestGithub(); });
  expect(Linking.openURL).toHaveBeenCalledTimes(1);
  expect(Linking.openURL).toHaveBeenCalledWith(repository.url);
  expect(ui('Alert').props.visible).toBe(false);
});

test('GitHub button reports failures to open the repository', async () => {
  const host = setup('codex');
  mockGithubDiscovery.status = 'found';
  mockGithubDiscovery.repository = { directory: '/repo', nameWithOwner: 'owner/repo', url: 'https://github.com/owner/repo' };
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('No link handler available'));
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  await act(async () => { ui('TerminalScreen').props.onRequestGithub(); });
  expect(ui('Alert').props.visible).toBe(true);
  expect(ui('Alert').props.title).toBe('terminal.linkOpenFailed');
  expect(ui('Alert').props.message).toContain('No link handler available');
});

test('attachment picker keeps the opening composer blur source and clears it for normal attachments', async () => {
  const host = setup('codex');
  const composerTarget = createRef<View>();
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  act(() => { ui('TerminalScreen').props.onRequestAttachment(composerTarget); });
  expect(ui('AttachmentSheet').props.visible).toBe(true);
  expect(ui('AttachmentSheet').props.blurTarget).toBe(composerTarget);

  act(() => { ui('AttachmentSheet').props.onClose(); });
  act(() => { ui('TerminalScreen').props.onRequestAttachment(); });
  expect(ui('AttachmentSheet').props.visible).toBe(true);
  expect(ui('AttachmentSheet').props.blurTarget).toBeUndefined();
});

test('a background upload joins the original draft after switching terminals', async () => {
  const host = setup('codex');
  const store = host.props.composerStore;
  const [first] = host.props.terminalTargets;
  const other = { ...first, key: 'other', session: { ...first.session, terminalId: 'other' } };
  const props = { ...host.props, terminalTargets: [first, other] };
  store.inputMode.dispatch('compose');
  await act(async () => { renderer = create(<SessionScreen {...props} />); });
  act(() => { ui('TerminalScreen').props.onRequestAttachment(); });
  const { finish } = ui('AttachmentSheet').props.onUploadStart('file', jest.fn());
  act(() => { ui('AttachmentSheet').props.onClose(); });
  store.setText(first.key, 'Typed during upload');
  expect(store.submitDraft(first.key)).toBeNull();
  act(() => renderer.update(<SessionScreen {...props} terminalState={{
    sessions: [first.session, other.session], activeTerminalId: other.session.terminalId,
  }} />));
  const attachment = { remotePath: '/uploads/file', previewUri: null, dispose: jest.fn() };
  act(() => { finish(attachment); });
  expect(store.snapshot(first.key).text).toBe('Typed during upload');
  expect(store.snapshot(first.key).attachments).toEqual([expect.objectContaining(attachment)]);
  expect(store.snapshot(other.key).attachments).toHaveLength(0);
});

test('only the visible foreground pane owns alert suppression, including on resume', async () => {
  const host = setup('codex');
  const suppress = jest.mocked(suppressAgentAlertsForPane);
  const releaseFirst = jest.fn();
  const releaseSecond = jest.fn();
  suppress.mockClear().mockReturnValueOnce(releaseFirst).mockReturnValueOnce(releaseSecond);
  const [first] = host.props.terminalTargets;
  first.session.kind = 'herdr';
  const other = { ...first, key: 'other', session: { ...first.session, terminalId: 'other', paneId: 'split' } };
  const screen = (activeTerminalId: string) => <SessionScreen {...host.props}
    terminalTargets={[first, other]} terminalState={{ sessions: [first.session, other.session], activeTerminalId }} />;
  await act(async () => { renderer = create(screen(first.session.terminalId)); });
  expect(suppress).toHaveBeenLastCalledWith('viewed-pane', 'host-1', first.session.paneId);
  act(() => renderer.update(screen(other.session.terminalId)));
  expect(releaseFirst).toHaveBeenCalledTimes(1);
  expect(suppress).toHaveBeenLastCalledWith('viewed-pane', 'host-1', 'split');
  act(() => { for (const listener of mockAppStateListeners) listener('background'); });
  expect(releaseSecond).toHaveBeenCalledTimes(1);
  expect(suppress).toHaveBeenCalledTimes(2);
  act(() => { for (const listener of mockAppStateListeners) listener('active'); });
  expect(suppress).toHaveBeenCalledTimes(3);
  expect(suppress).toHaveBeenLastCalledWith('viewed-pane', 'host-1', 'split');
});

test('a raw terminal receives every uploaded path with separators when the user returns to it', async () => {
  const host = setup('codex');
  const [first] = host.props.terminalTargets;
  const other = { ...first, key: 'other', session: { ...first.session, terminalId: 'other' } };
  const screen = (activeTerminalId: string) => <SessionScreen {...host.props}
    terminalTargets={[first, other]} terminalState={{ sessions: [first.session, other.session], activeTerminalId }} />;
  await act(async () => { renderer = create(screen(first.session.terminalId)); });
  act(() => { ui('TerminalScreen').props.onRequestAttachment(); });
  const { finish } = ui('AttachmentSheet').props.onUploadStart('file', jest.fn());
  const { finish: finishSecond } = ui('AttachmentSheet').props.onUploadStart('second', jest.fn());
  act(() => { ui('AttachmentSheet').props.onClose(); });
  act(() => renderer.update(screen(other.session.terminalId)));
  const dispose = jest.fn();
  act(() => {
    finish({ remotePath: '/uploads/file', previewUri: null, dispose });
    finishSecond({ remotePath: '/uploads/second', previewUri: null, dispose });
  });
  expect(dispose).toHaveBeenCalledTimes(2);
  expect(ui('TerminalScreen').props.pasteRequest).toBeUndefined();
  act(() => renderer.update(screen(first.session.terminalId)));
  const request = ui('TerminalScreen').props.pasteRequest;
  expect(request.text).toBe('/uploads/file ');
  act(() => { ui('TerminalScreen').props.onPasteConsumed(request.id); });
  const secondRequest = ui('TerminalScreen').props.pasteRequest;
  expect(secondRequest.text).toBe('/uploads/second ');
  act(() => { ui('TerminalScreen').props.onPasteConsumed(secondRequest.id); });
  expect(ui('TerminalScreen').props.pasteRequest).toBeUndefined();
});

test('edge exit reuses rail navigation and retains the terminal across visibility, keyboard, and connection changes', async () => {
  const host = setup('codex');
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  const surface = ui('TerminalScreen');
  const gesture = () => renderer.root.findByType(SessionExitGesture);
  expect(gesture().props.enabled).toBe(true);
  expect(gesture().props.onExit).toBe(host.props.onExit);
  expect(surface.findAllByProps({ accessibilityLabel: 'session.backToHerd' })).toHaveLength(0);
  expect(surface.findAllByProps({ accessibilityLabel: 'session.shells' })).toHaveLength(0);
  act(() => { gesture().props.onExit(); });
  expect(host.props.onExit).toHaveBeenCalledTimes(1);

  host.props.visible = false;
  act(() => { renderer.update(<SessionScreen {...host.props} />); });
  expect(gesture().props.enabled).toBe(false);
  expect(ui('TerminalScreen')).toBe(surface);
  host.props.visible = true;
  host.props.client = null as unknown as Props['client'];
  act(() => { renderer.update(<SessionScreen {...host.props} />); });
  act(() => { publishKeyboard(true); });
  expect(gesture().props.enabled).toBe(true);
  act(() => { gesture().props.onExit(); });
  expect(host.props.onExit).toHaveBeenCalledTimes(2);
  expect(host.props.onCloseTerminal).not.toHaveBeenCalled();
  expect(host.client?.terminal.closeTerminalBridge).not.toHaveBeenCalled();
  expect(ui('TerminalScreen')).toBe(surface);
});

test('edge exit is suspended behind app overlays, session sheets, and while inactive', async () => {
  const host = setup('codex');
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  const enabled = () => renderer.root.findByType(SessionExitGesture).props.enabled;
  host.props.attentionVisible = false;
  act(() => { renderer.update(<SessionScreen {...host.props} />); });
  expect(enabled()).toBe(false);
  host.props.attentionVisible = true;
  act(() => { renderer.update(<SessionScreen {...host.props} />); });
  expect(enabled()).toBe(true);
  act(() => { ui('TerminalScreen').props.onRequestAttachment(); });
  expect(enabled()).toBe(false);
  act(() => { ui('AttachmentSheet').props.onClose(); });
  expect(enabled()).toBe(true);
  act(() => { renderer.root.findByType(TerminalTabRail).props.onNew(); });
  expect(enabled()).toBe(false);
  act(() => { ui('EditorSheet').props.onClose(); });
  expect(enabled()).toBe(true);
  act(() => { for (const listener of mockAppStateListeners) listener('inactive'); });
  expect(enabled()).toBe(false);
  act(() => { for (const listener of mockAppStateListeners) listener('active'); });
  expect(enabled()).toBe(true);
  expect(host.props.onExit).not.toHaveBeenCalled();
});

test('interacting with a completed agent acknowledges it through Herdr once per pending request', async () => {
  const host = setup('codex');
  host.pane.agent_status = 'done';
  let finishFocus!: (value: object) => void;
  host.native.requestHerdrApi.mockImplementationOnce(() => new Promise(resolve => {
    finishFocus = resolve;
  }));
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  expect(host.native.requestHerdrApi).not.toHaveBeenCalled();

  const terminal = ui('TerminalScreen');
  let touchSurface = terminal.parent;
  while (touchSurface && !touchSurface.props.onTouchStart) touchSurface = touchSurface.parent;
  expect(touchSurface).not.toBeNull();
  act(() => {
    touchSurface!.props.onTouchStart();
    terminal.props.onInteraction(host.props.terminalTargets[0]);
    terminal.props.onInteraction(host.props.terminalTargets[0]);
  });
  expect(host.native.requestHerdrApi).toHaveBeenCalledTimes(1);
  expect(host.native.requestHerdrApi).toHaveBeenCalledWith({
    method: 'pane.focus', params: { pane_id: host.pane.pane_id },
  });
  // The UI waits for authoritative state; touching does not rewrite a cached status.
  expect(host.pane.agent_status).toBe('done');
  await act(async () => { finishFocus({}); });

  host.pane.agent_status = 'idle';
  act(() => { terminal.props.onInteraction(host.props.terminalTargets[0]); });
  expect(host.native.requestHerdrApi).toHaveBeenCalledTimes(1);
  host.pane.agent_status = 'done';
  await act(async () => { terminal.props.onInteraction(host.props.terminalTargets[0]); });
  expect(host.native.requestHerdrApi).toHaveBeenCalledTimes(2);
});

test.each(['working', 'blocked', 'idle'] as const)('interaction preserves an agent’s %s status', async status => {
  const host = setup('codex');
  host.pane.agent_status = status;
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  act(() => { ui('TerminalScreen').props.onInteraction(host.props.terminalTargets[0]); });
  expect(host.native.requestHerdrApi).not.toHaveBeenCalled();
  expect(host.pane.agent_status).toBe(status);
});

test.each(['hidden', 'background', 'offline', 'stale', 'different-terminal'] as const)(
  'does not acknowledge completion from an ineligible %s interaction',
  async reason => {
    const host = setup('codex');
    host.pane.agent_status = 'done';
    if (reason === 'hidden') host.props.visible = false;
    if (reason === 'offline') Object.assign(host.client, { activeNative: null });
    if (reason === 'stale') host.native.hostState.mockReturnValue({
      syncStatus: 'synced', freshness: 'stale', snapshot: host.props.snapshot,
    });
    const target = host.props.terminalTargets[0];
    if (reason === 'different-terminal') target.session = {
      ...target.session, terminalId: 'replaced-terminal',
    };
    await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
    if (reason === 'background') {
      act(() => { for (const listener of mockAppStateListeners) listener('background'); });
    }
    act(() => { ui('TerminalScreen').props.onInteraction(target); });
    expect(host.native.requestHerdrApi).not.toHaveBeenCalled();
  },
);

test('shell navigation is only shown on demand and reserves no terminal space', async () => {
  const host = setup('codex');
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  const surface = ui('TerminalScreen');
  const sheet = () => renderer.root.findAllByType(Modal).find(node => node.findAllByType(TerminalTabRail).length)!;
  expect(surface.props.sessionChromeInset ?? 0).toBe(0);
  expect(sheet().props.visible).toBe(false);
  act(() => { surface.props.onOpenShells(); });
  expect(sheet().props.visible).toBe(true);
  expect(renderer.root.findByType(SessionExitGesture).props.enabled).toBe(false);
  act(() => { sheet().props.onRequestClose(); });
  expect(sheet().props.visible).toBe(false);
  for (const height of [300, 120, 0]) {
    act(() => moveKeyboard(height));
    expect(ui('TerminalScreen')).toBe(surface);
    expect(sheet().props.visible).toBe(false);
  }
});


test('Shells skips a focused empty tab left behind by an exited terminal', () => {
  const host = setup('codex');
  const live = { ...host.props.snapshot.tabs[0], pane_count: 1, focused: false };
  const exited = { ...live, tab_id: 'exited', pane_count: 0, focused: true };
  const snapshot = {
    ...host.props.snapshot,
    tabs: [exited, live],
    workspaces: [{ ...host.props.snapshot.workspaces[0], active_tab_id: exited.tab_id }],
  };
  host.props.snapshot = snapshot;
  host.setSnapshot(snapshot);
  act(() => { renderer = create(<SessionScreen {...host.props} />); });
  act(() => { ui('TerminalScreen').props.onOpenShells(); });
  const rail = renderer.root.findByType(TerminalTabRail);
  expect(rail.props.tabs).toEqual([expect.objectContaining({ id: live.tab_id })]);
  expect(rail.props.selectedTabId).toBe(live.tab_id);
});

test('volume key tab navigation uses the current action after settings change', async () => {
  const host = setup('codex');
  const nextPane = {
    ...host.pane,
    pane_id: 'pane-2',
    terminal_id: 'terminal-2',
    tab_id: 'tab-2',
    focused: false,
  };
  const snapshot = {
    ...host.props.snapshot,
    panes: [host.pane, nextPane],
    tabs: [
      ...host.props.snapshot.tabs,
      { workspace_id: 'workspace-1', tab_id: 'tab-2', focused: false },
    ],
  } as HerdrSnapshot;
  host.props.snapshot = snapshot;
  host.setSnapshot(snapshot);
  Object.assign(host.native, { requestHerdrApi: jest.fn(async () => ({})) });

  act(() => { renderer = create(<SessionScreen {...host.props} />); });
  act(() => renderer.update(<SessionScreen {...host.props} terminalPreferences={{
    ...host.props.terminalPreferences,
    volumeDownAction: 'terminal-tab',
  }} />));
  await act(async () => { for (const listener of mockVolumeKeyListeners) listener('down'); });

  expect(host.props.onActivateTerminal).toHaveBeenCalledWith(nextPane);
});

test('rapid terminal selections keep editing available while both server focus requests run', async () => {
  const host = setup('codex');
  const panes = Array.from({ length: 3 }, (_, index) => ({ ...host.pane,
    pane_id: `pane-${index + 1}`, terminal_id: `terminal-${index + 1}`, tab_id: `tab-${index + 1}`,
  }));
  const snapshot = { ...host.props.snapshot, panes, tabs: panes.map(pane => ({
    ...host.props.snapshot.tabs[0], tab_id: pane.tab_id,
  })) };
  host.props.snapshot = snapshot;
  host.setSnapshot(snapshot);
  const finish: Array<() => void> = [];
  const request = jest.fn(() => new Promise<void>(resolve => finish.push(resolve)));
  Object.assign(host.native, { requestHerdrApi: request });
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  const rail = () => renderer.root.findByType(TerminalTabRail);
  act(() => { rail().props.onSelect(rail().props.tabs[1]); });
  expect(rail().props.busy).toBe(false);
  act(() => { rail().props.onSelect(rail().props.tabs[2]); });
  expect(request).toHaveBeenCalledWith({ method: 'tab.focus', params: { tab_id: 'tab-2' } });
  expect(request).toHaveBeenCalledWith({ method: 'tab.focus', params: { tab_id: 'tab-3' } });
  expect(host.props.onActivateTerminal).toHaveBeenLastCalledWith(panes[2]);
  await act(async () => { finish.forEach(resolve => resolve()); });
});

test('an active SSH tab remains selected when a focused Herdr workspace appears', () => {
  const host = setup('codex');
  const shell = {
    terminalId: '__whip_ssh_shell__:1', paneId: '__whip_ssh_shell__:1',
    title: 'Build', kind: 'ssh' as const, status: 'connected' as const, reconnectAttempt: 0,
  };
  host.props.terminalState = { sessions: [shell], activeTerminalId: shell.terminalId };
  host.props.terminalTargets = [{
    key: shell.terminalId, hostSessionId: host.props.hostSessionId, client: host.client, session: shell,
  }];
  act(() => { renderer = create(<SessionScreen {...host.props} />); });
  expect(host.props.onActivateTerminal).not.toHaveBeenCalled();
  expect(renderer.root.findAll(node => String(node.type) === 'Button' &&
    node.props.accessibilityLabel === 'session.openTab')).toHaveLength(1);
  expect(ui('TerminalScreen').props.activeTarget.session.terminalId).toBe(shell.terminalId);
});
afterEach(async () => {
  await act(async () => {
    renderer?.unmount();
    await browserRegistry.closeHost('runtime-1');
  });
  browserRegistry.registerRuntimes([]);
  jest.restoreAllMocks();
});

test('terminal web links open in app without a global browser preference', async () => {
  const host = setup('codex');
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  const url = 'https://example.com/docs';
  await act(async () => { ui('TerminalScreen').props.onOpenLink(url); });
  const browsers = renderer.root.findAll(node => String(node.type) === 'WebView' && node.props.source?.uri === url);
  expect(browsers).toHaveLength(1);
  const modal = renderer.root.findAllByType(Modal).find(node => node.findAll(child => child === browsers[0]).length > 0);
  expect(modal?.props.visible).toBe(true);
  expect(browsers[0].props.allowsBackForwardNavigationGestures).toBe(true);
  const browserEdge = modal!.findAllByType(EdgeBackGesture).find(node => node.props.preferWebHistory)!;
  act(() => { browserEdge.props.onBack(); });
  expect(host.props.onExit).not.toHaveBeenCalled();
  expect(renderer.root.findAll(node => String(node.type) === 'WebView' && node.props.source?.uri === url)).toHaveLength(0);
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test.each([true, false])('terminal links use the host browser with tunneling=%s', async tunneling => {
  const host = setup('codex');
  const url = 'http://localhost:5173/docs';
  if (tunneling) mockTunneledHosts.add('saved-host');
  browserRegistry.registerRuntimes(connectedBrowserRuntimes([
    { id: 'host-1', hostId: 'saved-host', connectionStatus: 'ready' },
  ], () => host.native));
  const identity = { runtimeId: host.native.runtimeId, sessionId: 'manual-host-1-' + host.pane.terminal_id, paneId: host.pane.pane_id, terminalId: host.pane.terminal_id };
  const entry = browserRegistry.ensure(identity, host.native);
  const navigate = jest.spyOn(entry.controller, 'action').mockResolvedValue({});
  jest.mocked(supportsBrowserControl).mockReturnValue(true);
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  await act(async () => { ui('TerminalScreen').props.onOpenLink(url); });
  expect(navigate).toHaveBeenCalledWith('new_tab', { url });
  expect(browserRegistry.visibleId).toBe(identity.sessionId);
  expect(ui('BrowserTunnelingSetting').props.runtimeId).toBe(host.native.runtimeId);
  expect(mockTunneledHosts.has('saved-host')).toBe(tunneling);
  expect(host.native.startWebPreview).not.toHaveBeenCalled();
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test.each(['terminal', 'terminal links'])('%s opens a new tab or focuses the matching tab', async source => {
  const host = setup('codex');
  const url = 'https://example.com/docs?view=terminal#setup';
  const identity = { runtimeId: host.native.runtimeId, sessionId: 'manual-host-1-' + host.pane.terminal_id, paneId: host.pane.pane_id, terminalId: host.pane.terminal_id };
  const entry = browserRegistry.ensure(identity, host.native);
  const original = entry.controller.tab();
  entry.controller.navigation(original.id, { url: 'https://example.com/current', title: 'Current page', canGoBack: true, canGoForward: false });
  const action = jest.spyOn(entry.controller, 'action').mockResolvedValue({});
  jest.mocked(supportsBrowserControl).mockReturnValue(true);
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });

  const openLink = async () => {
    if (source === 'terminal') {
      await act(async () => { ui('TerminalScreen').props.onOpenLink(url); });
      return;
    }
    act(() => { ui('TerminalScreen').props.onRequestLinks(); });
    act(() => { ui('TerminalScreen').props.onLinksScanned([url]); });
    const link = renderer.root.find(node => String(node.type) === 'Button' && node.findAll(child => String(child.type) === 'Text' && child.props.children === url).length > 0);
    await act(async () => { link.props.onPress(); });
  };

  await openLink();
  expect(action).toHaveBeenCalledTimes(1);
  expect(action).toHaveBeenCalledWith('new_tab', { url });

  act(() => {
    const tab = entry.controller.newTab();
    entry.controller.navigation(tab.id, { url, title: 'Docs', canGoBack: true, canGoForward: false });
    entry.controller.select(original.id);
  });
  await openLink();

  expect(entry.controller.selectedTabId).toBe(entry.controller.tabs[1].id);
  expect(browserRegistry.visibleId).toBe(identity.sessionId);
  expect(entry.controller.tabs).toHaveLength(2);
  expect(original).toMatchObject({ url: 'https://example.com/current', title: 'Current page', canGoBack: true });
  expect(action).toHaveBeenCalledTimes(1);
});

test('legacy browser opens localhost directly when host tunneling is disabled', async () => {
  const host = setup('codex');
  const url = 'http://localhost:5173/docs';
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  await act(async () => { ui('TerminalScreen').props.onOpenLink(url); });
  expect(renderer.root.find(node => String(node.type) === 'WebView' && node.props.source?.uri === url)).toBeDefined();
  expect(host.native.startWebPreview).not.toHaveBeenCalled();
  expect(Linking.openURL).not.toHaveBeenCalled();
});

test('legacy browser cannot silently bypass an enabled host tunnel', async () => {
  const host = setup('codex');
  mockTunneledHosts.add('saved-host');
  browserRegistry.registerRuntimes(connectedBrowserRuntimes([
    { id: 'host-1', hostId: 'saved-host', connectionStatus: 'ready' },
  ], () => host.native));
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  const url = 'https://example.com/docs';
  await act(async () => {
    ui('TerminalScreen').props.onOpenLink(url);
  });
  expect(renderer.root.findAll(node => String(node.type) === 'WebView' && node.props.source?.uri === url)).toHaveLength(0);
  expect(Linking.openURL).not.toHaveBeenCalled();
  expect(host.native.startWebPreview).not.toHaveBeenCalled();
});

test('session renders before attachment and after its host runtime disconnects', async () => {
  const host = setup('codex');
  let runtime: typeof host.native | null = null;
  Object.defineProperties(host.client, {
    activeNative: { get: () => runtime },
    native: { get: () => {
      if (!runtime) throw new Error('Host runtime is not active');
      return runtime;
    } },
  });
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  expect(ui('TerminalScreen')).toBeDefined();

  runtime = host.native;
  await act(async () => { renderer.update(<SessionScreen {...host.props} />); });
  expect(ui('TerminalScreen')).toBeDefined();
  runtime = null;
  await act(async () => { renderer.update(<SessionScreen {...host.props} />); });
  expect(ui('TerminalScreen')).toBeDefined();
});

test('the neighboring browser control keeps its toolbar slot while disconnected', async () => {
  const host = setup('codex');
  const identity = { runtimeId: host.native.runtimeId, sessionId: 'browser-reconnect', paneId: host.pane.pane_id, terminalId: host.pane.terminal_id };
  browserRegistry.ensure(identity, host.native);
  await act(async () => { renderer = create(<SessionScreen {...host.props} />); });
  const browser = renderer.root.findByProps({ accessibilityLabel: 'terminal.openBrowser' });
  await act(async () => { renderer.update(<SessionScreen {...host.props} client={null} />); });
  expect(renderer.root.findByProps({ accessibilityLabel: 'terminal.openBrowser' })).toBe(browser);
  expect(browser.props.disabled).toBe(true);
  await act(async () => { await browserRegistry.close(identity.sessionId); });
  expect(renderer.root.findByProps({ accessibilityLabel: 'terminal.openBrowser' })).toBe(browser);
  expect(browser.props.disabled).toBe(true);
});

test('a forwarded pane cannot browse or upload files on the gateway', () => {
  const { props } = setup('codex');
  const routes = { 'pane-1': { ownerSessionId: 'other', ownerPaneId: 'local', selected: true } };
  act(() => { renderer = create(<SessionScreen {...props} paneRoutes={routes} />); });
  const terminal = ui('TerminalScreen');
  act(() => { terminal.props.onRequestFiles(); });
  expect(props.onOpenFiles).not.toHaveBeenCalled();
  expect(ui('Alert').props.title).toBe('terminal.directFilesTitle');
  expect(terminal.props.onRequestAttachment).toBe(terminal.props.onImagePasteBlocked);
  expect(terminal.props.onRequestGithub).toBeUndefined();
});

test('the Spaces toggle leaves Back and the active renderer intact', () => {
  const { props } = setup('codex');
  const sidebar = { width: 280, toggle: jest.fn(), needsAttention: false };
  act(() => { renderer = create(<SessionScreen {...props} sidebar={sidebar} />); });
  const terminal = ui('TerminalScreen');
  const hide = terminal.findByProps({ accessibilityLabel: 'session.hideSpaces' });
  const title = props.terminalState.sessions[0].title;
  expect(renderer.root.findAll(node => String(node.type) === 'Text' && node.props.children === title)).toHaveLength(0);
  expect(hide.props.accessibilityState.expanded).toBe(true);
  act(() => { hide.props.onPress(); });
  expect(sidebar.toggle).toHaveBeenCalledTimes(1);
  expect(props.onExit).not.toHaveBeenCalled();
  act(() => renderer.update(<SessionScreen {...props} sidebar={{ ...sidebar, width: 0, needsAttention: true }} />));
  expect(ui('TerminalScreen')).toBe(terminal);
  expect(terminal.props.sidebarWidth).toBe(0);
  const show = terminal.findByProps({ accessibilityLabel: 'session.showSpaces' });
  expect(show.props.accessibilityState.expanded).toBe(false);
  expect(show.props.accessibilityHint).toBe('session.paneNeedsYou');
  act(() => { show.props.onPress(); });
  expect(sidebar.toggle).toHaveBeenCalledTimes(2);
  act(() => { terminal.props.onOpenShells(); });
  act(() => { renderer.root.findByProps({ accessibilityLabel: 'session.backToHerd' }).props.onPress(); });
  expect(props.onExit).toHaveBeenCalledTimes(1);
  act(() => renderer.update(<SessionScreen {...props} />));
  expect(ui('TerminalScreen')).toBe(terminal);
  expect(terminal.props.sidebarControl).toBeUndefined();
});

test('Spaces stays reachable while the terminal strip is hidden without an active target', () => {
  const { props } = setup('codex');
  const sidebar = { width: 0, toggle: jest.fn(), needsAttention: false };
  act(() => { renderer = create(<SessionScreen {...props} terminalTargets={[]} sidebar={sidebar} />); });
  expect(ui('TerminalScreen').findAllByProps({ accessibilityLabel: 'session.showSpaces' })).toHaveLength(0);
  const show = renderer.root.findByProps({ accessibilityLabel: 'session.showSpaces' });
  act(() => { show.props.onPress(); });
  expect(sidebar.toggle).toHaveBeenCalledTimes(1);
});
