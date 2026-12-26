import { createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  TerminalRendererHost,
  type TerminalRendererHandle,
} from '../src/components/TerminalRendererHost';
import { TerminalScreen } from '../src/components/TerminalScreen';
import { TerminalComposerStore } from '../src/lib/terminalComposerStore';
import {
  terminalInputPaused,
  terminalLiveInputDisabled,
  type TerminalRenderTarget,
} from '../src/lib/terminalRenderer';
import type { TerminalPreferences } from '../src/services/devicePreferences';
import { TerminalBridgeController } from '../src/services/TerminalBridgeController';
import type { HostRuntimeConnection } from 'react-native-saddle-ssh';

jest.mock('expo/virtual/env', () => ({ env: {} }));
jest.mock('expo-file-system', () => ({ Directory: jest.fn(), File: jest.fn(), Paths: {} }));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  selectionAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));
jest.mock('../src/components/GitHubMark', () => ({ GitHubMark: 'GitHubMark' }));
jest.mock('../src/services/remoteFileTransfer', () => ({ cacheRemoteFile: jest.fn() }));
jest.mock('../src/services/composerImagePaste', () => ({ uploadPastedComposerImage: jest.fn() }));
jest.mock('../src/services/attachmentPaste', () => ({ discardClipboardAttachment: jest.fn() }));
jest.mock('lucide-react-native/icons/arrow-big-up', () => ('ArrowBigUp'));
jest.mock('lucide-react-native/icons/arrow-down', () => ('ArrowDown'));
jest.mock('lucide-react-native/icons/arrow-left', () => ('ArrowLeft'));
jest.mock('lucide-react-native/icons/arrow-right', () => ('ArrowRight'));
jest.mock('lucide-react-native/icons/arrow-right-to-line', () => ('ArrowRightToLine'));
jest.mock('lucide-react-native/icons/arrow-up', () => ('ArrowUp'));
jest.mock('lucide-react-native/icons/delete', () => ('Delete'));
jest.mock('lucide-react-native/icons/book-open', () => ('BookOpen'));
jest.mock('lucide-react-native/icons/check', () => ('Check'));
jest.mock('lucide-react-native/icons/chevron-down', () => ('ChevronDown'));
jest.mock('lucide-react-native/icons/chevron-left', () => ('ChevronLeft'));
jest.mock('lucide-react-native/icons/chevron-right', () => ('ChevronRight'));
jest.mock('lucide-react-native/icons/chevron-up', () => ('ChevronUp'));
jest.mock('lucide-react-native/icons/circle-alert', () => ('CircleAlert'));
jest.mock('lucide-react-native/icons/circle-arrow-out-up-left', () => ('CircleArrowOutUpLeft'));
jest.mock('lucide-react-native/icons/circle-check', () => ('CircleCheck'));
jest.mock('lucide-react-native/icons/circle-question-mark', () => ('CircleHelp'));
jest.mock('lucide-react-native/icons/circle-x', () => ('CircleX'));
jest.mock('lucide-react-native/icons/clipboard-paste', () => ('ClipboardPaste'));
jest.mock('lucide-react-native/icons/copy', () => ('Copy'));
jest.mock('lucide-react-native/icons/corner-down-left', () => ('CornerDownLeft'));
jest.mock('lucide-react-native/icons/earth', () => ('Globe2'));
jest.mock('lucide-react-native/icons/external-link', () => ('ExternalLink'));
jest.mock('lucide-react-native/icons/file', () => ('File'));
jest.mock('lucide-react-native/icons/file-diff', () => ('FileDiff'));
jest.mock('lucide-react-native/icons/file-plus', () => ('FilePlus'));
jest.mock('lucide-react-native/icons/folder-open', () => ('FolderOpen'));
jest.mock('lucide-react-native/icons/keyboard', () => ('Keyboard'));
jest.mock('lucide-react-native/icons/keyboard-off', () => ('KeyboardOff'));
jest.mock('lucide-react-native/icons/link', () => ('Link'));
jest.mock('lucide-react-native/icons/message-circle', () => ('MessageCircle'));
jest.mock('lucide-react-native/icons/minimize-2', () => ('Minimize2'));
jest.mock('lucide-react-native/icons/option', () => ('Option'));
jest.mock('lucide-react-native/icons/paperclip', () => ('Paperclip'));
jest.mock('lucide-react-native/icons/phone', () => ('Phone'));
jest.mock('lucide-react-native/icons/rotate-ccw-clock', () => ('History'));
jest.mock('lucide-react-native/icons/search', () => ('Search'));
jest.mock('lucide-react-native/icons/send', () => ('Send'));
jest.mock('lucide-react-native/icons/square-terminal', () => ('SquareTerminal'));
jest.mock('lucide-react-native/icons/triangle-alert', () => ('TriangleAlert'));
jest.mock('lucide-react-native/icons/undo-2', () => ('Undo2'));
jest.mock('lucide-react-native/icons/volume-2', () => ('Volume2'));
jest.mock('lucide-react-native/icons/volume-x', () => ('VolumeX'));
jest.mock('lucide-react-native/icons/x', () => ('X'));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Circle: 'Circle' }));
jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native', () => {
  const mockListeners = new Set<(mockState: string) => void>();
  return {
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    ScrollView: 'ScrollView',
    TextInput: 'TextInput',
    Modal: 'Modal',
    ActivityIndicator: 'ActivityIndicator',
    BackHandler: { addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
    Dimensions: { get: () => ({ width: 400, height: 800 }) },
    Keyboard: { addListener: jest.fn(() => ({ remove: jest.fn() })), dismiss: jest.fn() },
    StyleSheet: { absoluteFill: {}, create: <T,>(styles: T): T => styles },
    useColorScheme: () => 'light',
    useWindowDimensions: () => ({ width: 400, height: 800, scale: 2, fontScale: 1 }),
    AppState: {
      currentState: 'active',
      listeners: mockListeners,
      addEventListener: jest.fn((_event: string, listener: (state: string) => void) => {
        mockListeners.add(listener);
        return { remove: () => mockListeners.delete(listener) };
      }),
    },
    Platform: {
      OS: 'android',
      Version: 35,
      select: (options: Record<string, unknown>) => options.android ?? options.default,
    },
  };
});
jest.mock('../src/components/NativeTerminalInput', () => {
  const React = require('react');
  return {
    NativeTerminalInput: React.forwardRef(
      (props: { binding: string; onTerminalInput: (event: unknown) => void }, ref: unknown) => {
        React.useImperativeHandle(
          ref,
          () => ({
            focus: jest.fn(),
            blur: jest.fn(),
            reset: jest.fn(),
            setEnabled: jest.fn(),
            handOver: jest.fn(),
            modifiedInput: jest.fn(),
            cursorKeys: jest.fn(),
            kittyKeyboard: jest.fn(),
            barrier: (binding: string, commandId: number) =>
              props.onTerminalInput({ nativeEvent: { binding, commandId } }),
          }),
          [props],
        );
        return require('react/jsx-runtime').jsx('WhipTerminalInput', props);
      },
    ),
  };
});
jest.mock('react-native-reanimated', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: { View: 'AnimatedView' },
    useAnimatedRef: () => React.createRef(),
    useAnimatedReaction: jest.fn(),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    useDerivedValue: <T,>(fn: () => T) => ({ value: fn() }),
    useSharedValue: <T,>(value: T) => ({ value }),
    withTiming: <T,>(value: T) => value,
  };
});
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (callback: (...args: unknown[]) => void, ...args: unknown[]) =>
    callback(...args),
}));
jest.mock('react-native-webview', () => ({
  __esModule: true,
  default: 'WebView',
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('@rn-primitives/portal', () => ({
  Portal: ({ children }: { children: unknown }) => children,
}));
jest.mock('@react-native-clipboard/clipboard', () => ({
  getString: jest.fn(async () => ''),
  setString: jest.fn(),
}));
jest.mock('../src/services/networkDiagnostics', () => ({
  networkErrorMessage: (reason: unknown) => String(reason),
  recordNetworkDiagnostic: jest.fn(),
}));
jest.mock(
  '../src/services/performanceTrace',
  () =>
    new Proxy(
      { __esModule: true },
      {
        get: (target, property) =>
          property in target
            ? target[property as keyof typeof target]
            : jest.fn(() => null),
      },
    ),
);
jest.mock('../src/services/terminalAssets', () => ({
  IOS_TERMINAL_ASSETS: null,
}));
jest.mock('../src/services/volumeKeys', () => ({
  addTerminalVolumeKeyListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('../src/hooks/usePresentationSize', () => ({
  usePresentationSize: () => null,
}));
jest.mock('../src/hooks/useKeyboardInset', () => ({
  useKeyboardInset: () => ({
    inset: 0,
    animatedInset: { value: 0 },
    animatedHeight: { value: 800 },
    visible: false,
    onLayout: jest.fn(),
  }),
}));
jest.mock('../src/hooks/useClipboardCopyFeedback', () => ({
  useClipboardCopyFeedback: jest.fn(),
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassOverlayHost: ({ children }: { children: unknown }) => children,
  GlassPortal: ({ children }: { children: unknown }) => children,
  GlassSurface: 'GlassSurface',
  useAppGlassEnabled: () => false,
}));
jest.mock('../src/components/OverlayScrollbar', () => ({
  OverlayScrollbar: 'OverlayScrollbar',
}));
jest.mock('../src/components/MessageComposer', () => ({
  MessageComposer: 'MessageComposer',
  ComposerVoiceButton: 'ComposerVoiceButton',
}));
jest.mock('../src/components/app-ui', () => ({
  AnimatedAgentStatusGlyph: 'AgentGlyph',
  IconButton: 'IconButton',
  useReducedMotion: () => true,
}));
jest.mock('../src/components/ui/button', () => ({ Button: 'Button' }));
jest.mock('../src/components/ui/input', () => ({ Input: 'Input' }));
jest.mock('../src/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('../src/theme', () => ({
  useTheme: () => ({ colors: {}, scheme: 'light' }),
  latestButtonStyle: () => ({}),
}));
jest.mock('../src/services/operationalDiagnostics', () => ({
  recordOperationalDiagnostic: jest.fn(),
  operationalErrorDetails: () => ({}),
}));
jest.mock('@shopify/flash-list', () => ({ FlashList: 'FlashList' }));
jest.mock('react-native-saddle-ssh', () => ({}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
  }),
}));

const defaultTerminalPreferences: TerminalPreferences = {
  fullscreen: true,
  useModifierKeyIcons: false,
  volumeUpAction: 'none',
  volumeDownAction: 'none',
  fontSize: 11,
  xrFontSize: 8,
  scrollback: 5000,
  xtermCacheCapacity: 6,
  cursorBlink: true,
  doubleTapAction: 'tab',
  afkMode: false,
  visualHints: false,
  backgroundImageUri: null,
  backgroundDimming: 60,
};

function makeRuntime(overrides: Partial<HostRuntimeConnection> = {}): HostRuntimeConnection {
  return {
    runtimeId: 'host-1',
    runtimeIncarnation: 1,
    localTerminalScrollback: true,
    status: () => ({ state: 'connected', generation: 1, reconnectAttempt: 0 }),
    bindTerminalRenderer: jest.fn(),
    updateTerminalRenderer: jest.fn(),
    detachTerminalRenderer: jest.fn(),
    reserveTerminalInput: jest.fn(() => ({
      prepare: jest.fn(async () => {}),
      checkActive: jest.fn(),
      write: jest.fn(async () => {}),
      paste: jest.fn(async () => {}),
      bindSubmission: jest.fn(),
      finish: jest.fn(),
    })),
    attachTerminalDelivery: jest.fn(() => ({
      generation: '1',
      detach: jest.fn(),
      takeBatch: jest.fn(() => null),
      acknowledgeBatch: jest.fn(),
    })),
    hasHerdrBridge: jest.fn(() => false),
    isHerdrBridgeOpening: jest.fn(() => false),
    herdrBridgeGeometry: jest.fn(() => undefined),
    herdrBridgeResize: jest.fn(async () => 'applied'),
    herdrBridgeFocus: jest.fn(),
    herdrBridgeProtocolState: jest.fn(() => ({ kittyKeyboardReportAll: false })),
    startHerdrBridge: jest.fn(async () => {}),
    suspendHerdrBridge: jest.fn(),
    detachHerdrBridge: jest.fn(),
    closeHerdrBridge: jest.fn(),
    closeAllHerdrBridges: jest.fn(),
    hasSshShell: jest.fn(() => false),
    sshShellGeometry: jest.fn(() => undefined),
    resizeSshShell: jest.fn(() => 'applied'),
    openSshShell: jest.fn(async () => {}),
    closeSshShell: jest.fn(),
    ...overrides,
  } as unknown as HostRuntimeConnection;
}

function makeTarget(
  terminalId: string,
  status: 'connecting' | 'connected' | 'disconnected' | 'error',
  kind: 'herdr' | 'ssh',
  controller: TerminalBridgeController,
  runtime: HostRuntimeConnection,
  extra: Partial<TerminalRenderTarget> = {},
): TerminalRenderTarget {
  return {
    key: `6:host-1${terminalId}`,
    hostSessionId: 'host-1',
    client: {
      native: runtime,
      activeNative: runtime,
      snapshot: jest.fn(),
      terminal: controller,
    },
    session: {
      terminalId,
      paneId: terminalId,
      title: terminalId,
      kind,
      status,
      reconnectAttempt: status === 'disconnected' ? 6 : 0,
    },
    ...extra,
  };
}

describe('network recovery UI and bridge behavior', () => {
  test('terminalLiveInputDisabled blocks disconnected and error while keeping initial connecting type-ahead', () => {
    const runtime = makeRuntime();
    const controller = new TerminalBridgeController(() => runtime);

    expect(terminalLiveInputDisabled(null)).toBe(true);
    expect(
      terminalLiveInputDisabled(makeTarget('t1', 'connecting', 'ssh', controller, runtime)),
    ).toBe(false);
    expect(
      terminalLiveInputDisabled(makeTarget('t1', 'connected', 'ssh', controller, runtime)),
    ).toBe(false);
    expect(
      terminalLiveInputDisabled(makeTarget('t1', 'disconnected', 'herdr', controller, runtime)),
    ).toBe(true);
    expect(
      terminalLiveInputDisabled(makeTarget('t1', 'error', 'ssh', controller, runtime)),
    ).toBe(true);
    const pausedRoute = makeTarget('t1', 'connected', 'herdr', controller, runtime, {
      route: {
        logicalId: 'core:1',
        forwarded: false,
        eligible: false,
        selected: false,
        attached: true,
        ticket: 't',
      },
    });
    expect(terminalInputPaused(pausedRoute)).toBe(true);
    expect(terminalLiveInputDisabled(pausedRoute)).toBe(true);
  });

  test('TerminalBridgeController marks SSH shell ended on closed callback and StaleOperation refusal', async () => {
    let closedHandler: ((reason: string) => void) | undefined;
    const runtime = makeRuntime({
      openSshShell: jest.fn(async (_id, _c, _r, _cw, _ch, handler) => {
        closedHandler = handler.closed;
      }),
    });
    const controller = new TerminalBridgeController(() => runtime);
    await controller.openTerminal('__whip_ssh_shell__:1', jest.fn());
    expect(controller.isSshShellEnded('__whip_ssh_shell__:1')).toBe(false);
    closedHandler?.('connection lost');
    expect(controller.isSshShellEnded('__whip_ssh_shell__:1')).toBe(true);

    const staleRuntime = makeRuntime({
      openSshShell: jest.fn(async () => {
        throw { tag: 'StaleOperation', inner: ['ended'] };
      }),
    });
    const staleController = new TerminalBridgeController(() => staleRuntime);
    await expect(
      staleController.openTerminal('__whip_ssh_shell__:2', jest.fn()),
    ).rejects.toBeDefined();
    expect(staleController.isSshShellEnded('__whip_ssh_shell__:2')).toBe(true);

    staleController.reset(staleRuntime);
    expect(staleController.isSshShellEnded('__whip_ssh_shell__:2')).toBe(false);
  });

  test('TerminalRendererHost resumes active Herdr pane first and never auto-reopens ended plain SSH shell', async () => {
    const { AppState } = require('react-native') as {
      AppState: { currentState: string; listeners: Set<(state: string) => void> };
    };
    const attachOrder: string[] = [];
    const openSshShell = jest.fn(async (id: string) => {
      attachOrder.push(id);
    });
    const runtime = makeRuntime({
      startHerdrBridge: jest.fn(async (id: string) => {
        attachOrder.push(id);
      }),
      openSshShell,
    });
    const controller = new TerminalBridgeController(() => runtime);
    controller.markSshShellEnded('__whip_ssh_shell__:1');

    const bgTarget = makeTarget('pane-bg', 'connected', 'herdr', controller, runtime, {
      prewarm: true,
    });
    const activeTarget = makeTarget('pane-visible', 'connected', 'herdr', controller, runtime);
    const endedSsh = makeTarget('__whip_ssh_shell__:1', 'error', 'ssh', controller, runtime, {
      prewarm: true,
    });
    const ref = createRef<TerminalRendererHandle>();

    const created = new Map<string, string | number>();
    const injectJavaScript = jest.fn((script: string) => {
      const match = /window\.herdrCreate\("([^"]+)", ("[^"]+"|\d+)\)/.exec(script);
      if (match) created.set(match[1], JSON.parse(match[2]) as string | number);
    });

    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(
        <TerminalRendererHost
          ref={ref}
          activeTarget={activeTarget}
          targets={[bgTarget, activeTarget, endedSsh]}
          visible
          renderingEnabled
          preferences={defaultTerminalPreferences}
          visualViewport={{ insets: { top: 0, bottom: 0 }, geometryBottomInset: 0 }}
          onInput={jest.fn()}
          onScroll={jest.fn()}
          onOfflineScroll={jest.fn()}
          onOfflineSnapshot={jest.fn()}
          onSearchResult={jest.fn()}
          onLinksScanned={jest.fn()}
          onOpenLink={jest.fn()}
          onPaste={jest.fn()}
          onAddToComposer={jest.fn()}
          onBufferModeChange={jest.fn()}
          onVisualScrollState={jest.fn()}
          onScrollActivity={jest.fn()}
          onProtocolStateChange={jest.fn()}
          onTitleChange={jest.fn()}
          onXrFontSizeChange={jest.fn()}
          onFontSizeChange={jest.fn()}
          onStatus={jest.fn()}
          onError={jest.fn()}
        />,
        {
          createNodeMock: element =>
            element.type === 'WebView' ? { injectJavaScript, requestFocus: jest.fn() } : null,
        },
      );
    });
    const mountedWebView = tree.root.findByType('WebView' as never);
    await act(async () => {
      mountedWebView.props.onMessage({ nativeEvent: { data: JSON.stringify({ type: 'ready' }) } });
    });
    await act(async () => {
      for (const target of [bgTarget, activeTarget, endedSsh]) {
        const identity = created.get(target.key);
        expect(identity).toBeDefined();
        mountedWebView.props.onMessage({
          nativeEvent: { data: JSON.stringify({ type: 'terminal-ready', key: target.key, identity }) },
        });
        mountedWebView.props.onMessage({
          nativeEvent: {
            data: JSON.stringify({
              type: 'resize',
              source: 'fit',
              key: target.key,
              identity,
              cols: 80,
              rows: 24,
              cellWidthPx: 8,
              cellHeightPx: 16,
            }),
          },
        });
      }
    });
    // Ended SSH shell must never have been opened.
    expect(openSshShell).not.toHaveBeenCalled();

    // Background then foreground: active visible pane must connect BEFORE bgTarget.
    attachOrder.length = 0;
    await act(async () => {
      AppState.currentState = 'background';
      for (const listener of AppState.listeners) listener('background');
    });
    await act(async () => {
      AppState.currentState = 'active';
      for (const listener of AppState.listeners) listener('active');
    });
    expect(attachOrder[0]).toBe('pane-visible');
    expect(openSshShell).not.toHaveBeenCalled();

    await act(async () => {
      tree.unmount();
    });
  });

  test('TerminalScreen banner shows amber reconnecting indicator without of-5 cap and explicit Start fresh shell for ended SSH', async () => {
    const runtime = makeRuntime();
    const controller = new TerminalBridgeController(() => runtime);
    const composerStore = new TerminalComposerStore();

    const reconnectingHerdr = makeTarget('pane-1', 'disconnected', 'herdr', controller, runtime, {
      route: {
        logicalId: 'core:1',
        forwarded: false,
        eligible: false,
        selected: false,
        attached: true,
        ticket: 't1',
      },
    });
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(
        <TerminalScreen
          activeTarget={reconnectingHerdr}
          targets={[reconnectingHerdr]}
          visible
          preferences={defaultTerminalPreferences}
          controlUsage={{}}
          historyEntries={[]}
          composerStore={composerStore}
          onControlUse={jest.fn()}
          onHistoryEntry={jest.fn()}
          onFontSizeChange={jest.fn()}
          onClose={jest.fn()}
          onStatus={jest.fn()}
        />,
      );
    });
    const dot = tree.root.findByProps({ testID: 'terminal-status-dot' });
    expect(String(dot.props.className)).toContain('bg-terminal-accent');
    const texts = tree.root
      .findAllByType('Text' as never)
      .map(node => node.props.children);
    expect(texts).toContain('terminal.reconnecting');
    expect(texts).toContain('terminal.reconnectingAttempt:{"attempt":6}');
    expect(texts).not.toContain('terminal.inputPaused');
    expect(texts).not.toContain('terminal.checkInput');

    // Now switch to an ended plain SSH shell with an unsent draft.
    controller.markSshShellEnded('__whip_ssh_shell__:1');
    const endedSsh = makeTarget('__whip_ssh_shell__:1', 'error', 'ssh', controller, runtime);
    composerStore.setText(endedSsh.key, 'echo keep my draft');
    const onStartFreshShell = jest.fn();

    await act(async () => {
      tree.update(
        <TerminalScreen
          activeTarget={endedSsh}
          hostReady={false}
          onStartFreshShell={onStartFreshShell}
          targets={[endedSsh]}
          visible
          preferences={defaultTerminalPreferences}
          controlUsage={{}}
          historyEntries={[]}
          composerStore={composerStore}
          onControlUse={jest.fn()}
          onHistoryEntry={jest.fn()}
          onFontSizeChange={jest.fn()}
          onClose={jest.fn()}
          onStatus={jest.fn()}
        />,
      );
    });
    const sshDot = tree.root.findByProps({ testID: 'terminal-status-dot' });
    expect(String(sshDot.props.className)).toContain('bg-terminal-error');
    const sshTexts = tree.root
      .findAllByType('Text' as never)
      .map(node => node.props.children);
    expect(sshTexts).toContain('terminal.sshShellEnded');
    expect(sshTexts).toContain('terminal.sshShellEndedCopy');
    // Start fresh shell button is disabled until hostReady is true.
    const freshButtonOffline = tree.root.findByProps({ testID: 'terminal-start-fresh-shell' });
    expect(freshButtonOffline.props.disabled).toBe(true);
    // Unsent draft is still preserved.
    expect(composerStore.snapshot(endedSsh.key).text).toBe('echo keep my draft');

    await act(async () => {
      tree.update(
        <TerminalScreen
          activeTarget={endedSsh}
          hostReady
          onStartFreshShell={onStartFreshShell}
          targets={[endedSsh]}
          visible
          preferences={defaultTerminalPreferences}
          controlUsage={{}}
          historyEntries={[]}
          composerStore={composerStore}
          onControlUse={jest.fn()}
          onHistoryEntry={jest.fn()}
          onFontSizeChange={jest.fn()}
          onClose={jest.fn()}
          onStatus={jest.fn()}
        />,
      );
    });
    const freshButtonOnline = tree.root.findByProps({ testID: 'terminal-start-fresh-shell' });
    expect(freshButtonOnline.props.disabled).toBe(false);
    await act(async () => {
      freshButtonOnline.props.onPress();
    });
    expect(onStartFreshShell).toHaveBeenCalledWith(endedSsh);

    await act(async () => {
      tree.unmount();
    });
  });
});
