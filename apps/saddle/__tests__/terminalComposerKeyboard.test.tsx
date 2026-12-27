import { useImperativeHandle, type ComponentProps, type Ref } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import * as Haptics from 'expo-haptics';
import Clipboard from '@react-native-clipboard/clipboard';
import {
  AppState,
  Keyboard,
  Platform,
} from 'react-native';

import { terminalPalettes } from '../src/lib/terminalPalette';
import { TerminalScreen } from '../src/components/TerminalScreen';
import { Button } from '../src/components/ui/button';
import { SCROLL_IDLE_MS } from '../src/hooks/useScrollActivity';
import {
  TERMINAL_CURSOR_CLEARANCE,
  TERMINAL_FLOATING_ACTION_GAP,
  terminalControlBarInset,
  terminalSessionChromeHeight,
} from '../src/lib/floatingChrome';
import { commitKeyboardState, endKeyboard, moveKeyboard, publishKeyboard, resetKeyboardController } from '../test-support/keyboardAnimation';
import { uploadPastedComposerImage } from '../src/services/composerImagePaste';
import { TerminalComposerStore } from '../src/lib/terminalComposerStore';
import type { TerminalInputMode } from '../src/lib/terminalInputMode';
import type { MessageComposer } from '../src/components/MessageComposer';
import { useAppGlassEnabled } from '../src/components/GlassSurface';
import type { TerminalSubmissionPermitLike } from 'react-native-saddle-ssh/src/terminalSubmissions';
import { browserRegistry } from '../src/browser/registry';

jest.mock('../src/services/composerImagePaste', () => ({ uploadPastedComposerImage: jest.fn() }));
jest.mock('../src/services/attachmentPaste', () => ({ discardClipboardAttachment: jest.fn() }));

jest.mock('react-native-css-interop/jsx-runtime', () =>
  jest.requireActual('react/jsx-runtime'),
);
jest.mock('react-native', () => ({
  codegenNativeCommands: () => ({
    focus: (input: typeof mockComposerHandle) => input.focus(),
    blur: (input: typeof mockComposerHandle) => mockNativeComposerBlur(input),
    setTextAndSelection: (input: typeof mockComposerHandle, _version: number, text: string, start: number, end: number) => {
      input.setNativeProps({ text });
      input.setSelection(start, end);
    },
  }),
  View: 'View',
  useColorScheme: () => mockScheme,
  ScrollView: 'ScrollView',
  Pressable: 'Pressable',
  Modal: 'Modal',
  Image: 'Image',
  ActivityIndicator: 'ActivityIndicator',
  NativeModules: {},
  Animated: { Value: jest.fn() },
  useWindowDimensions: () => require('../test-support/keyboardAnimation').keyboardWindow,
  Platform: { OS: 'android' },
  StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles },
  AppState: {
    currentState: 'active',
    addEventListener: (event: 'change' | 'focus', listener: (state: string) => void) => {
      mockAppStateListeners[event].add(listener);
      return { remove: () => mockAppStateListeners[event].delete(listener) };
    },
  },
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      mockBackListeners.push(listener);
      return { remove: () => { mockBackListeners.splice(mockBackListeners.indexOf(listener), 1); } };
    },
  },
  Keyboard: {
    addListener: jest.fn(),
    metrics: jest.fn(),
    isVisible: jest.fn(),
    dismiss: jest.fn(),
  },
}));
jest.mock('react-native-reanimated', () => require('../test-support/keyboardAnimation').reanimatedKeyboardMock);
jest.mock('@rn-primitives/portal', () => ({ Portal: 'Portal' }));
jest.mock('@shopify/flash-list', () => ({ FlashList: 'FlashList' }));
jest.mock('react-native-saddle-ssh', () => ({}));
jest.mock('../src/components/GitHubMark', () => ({ GitHubMark: 'GitHubMark' }));
jest.mock('../src/services/remoteFileTransfer', () => ({ cacheRemoteFile: jest.fn() }));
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
jest.mock('lucide-react-native/icons/file', () => ('File'));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Circle: 'Circle' }));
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
let mockSafeAreaTop = 0;
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: mockSafeAreaTop, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock('../src/components/TerminalRendererHost', () => ({
  TerminalRendererHost: 'TerminalRendererHost',
}));
jest.mock('../src/components/MessageComposer', () => ({
  MessageComposer: MockMessageComposer,
  ComposerVoiceButton: 'ComposerVoiceButton',
}));
jest.mock('../src/components/GlassSurface', () => ({
  GlassOverlayHost: 'GlassOverlayHost',
  GlassPortal: MockGlassPortal,
  GlassSurface: 'GlassSurface',
  useAppGlassEnabled: jest.fn(() => false),
}));
jest.mock('../src/components/OverlayScrollbar', () => ({
  OverlayScrollbar: 'OverlayScrollbar',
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
  useTheme: () => ({ colors: {}, scheme: mockScheme }),
  latestButtonStyle: () => ({}),
}));
jest.mock('../src/services/volumeKeys', () => ({
  addTerminalVolumeKeyListener: (listener: (key: 'up' | 'down') => void) => {
    mockVolumeKeyListeners.add(listener);
    return { remove: () => mockVolumeKeyListeners.delete(listener) };
  },
}));
jest.mock('../src/services/operationalDiagnostics', () => ({
  recordOperationalDiagnostic: jest.fn(),
  operationalErrorDetails: () => ({}),
}));

const mockNativeComposerBlur = jest.fn();
const mockComposerHandle = { focus: jest.fn(), blur: jest.fn(), isFocused: jest.fn(() => true), clear: jest.fn(), setNativeProps: jest.fn(), setSelection: jest.fn() };
const mockVolumeKeyListeners = new Set<(key: 'up' | 'down') => void>();
const mockAppStateListeners = { change: new Set<(state: string) => void>(), focus: new Set<(state: string) => void>() };
const mockBackListeners: (() => boolean)[] = [];
/** The real portal draws and removes its children one passive effect late, in a host elsewhere in the tree. */
let mockRealPortal = false;
const { Portal: MockRealPortal, PortalHost } = jest.requireActual<typeof import('@rn-primitives/portal')>('@rn-primitives/portal');
function MockGlassPortal(portalProps: ComponentProps<typeof MockRealPortal>) {
  return require('react/jsx-runtime').jsx(mockRealPortal ? MockRealPortal : 'Portal', portalProps);
}
function MockMessageComposer(composerProps: ComponentProps<typeof MessageComposer>) {
  useImperativeHandle(composerProps.inputRef as Ref<unknown>, () => mockComposerHandle);
  const { backdrop, header, footer } = composerProps.fullScreen ?? {};
  return require('react/jsx-runtime').jsxs('MessageComposer', { ...composerProps, children: [backdrop, header, composerProps.beforeInput, footer] });
}
const submitPastes = async (_target: unknown, parts: readonly string[], _first: boolean, permit: TerminalSubmissionPermitLike): Promise<void> => { await permit.dispatch([...parts]); };
const terminalHandle = {
  paste: jest.fn(),
  input: jest.fn((_data: unknown) => true),
  submitPastes: jest.fn(submitPastes),
  fit: jest.fn(),
  focus: jest.fn(),
  blur: jest.fn(),
  setKeyboardEnabled: jest.fn(),
  handOverKeyboard: jest.fn(),
  setInputModifiers: jest.fn(),
  clearSearch: jest.fn(),
  search: jest.fn(),
  cancelPendingResumeScroll: jest.fn(),
  changeFontSize: jest.fn(),
  scroll: jest.fn(),
};
const screenHeight = 800;
const keyboardOcclusion = 300;
const keyboardHeight = keyboardOcclusion - 34;
const controlBarHeight = terminalControlBarInset(34);
type Props = ComponentProps<typeof TerminalScreen>;
const mockHostStatus = jest.fn(() => ({ state: 'connected' }));
const target = {
  key: 'target-1',
  hostSessionId: 'host-1',
  client: { native: { runtimeId: 'host-1', runtimeIncarnation: 1, status: mockHostStatus } },
  session: {
    terminalId: 'terminal-1',
    paneId: 'pane-1',
    kind: 'herdr',
    title: 'Terminal',
    status: 'connected',
    reconnectAttempt: 0,
  },
} as unknown as Props['targets'][number];
const props: Props = {
  activeTarget: target,
  targets: [target],
  visible: true,
  compact: true,
  preferences: {
    fullscreen: true,
    useModifierKeyIcons: false,
    volumeUpAction: 'none',
    volumeDownAction: 'none',
    fontSize: 14,
    scrollback: 2000,
    xtermCacheCapacity: 4,
    cursorBlink: true,
    doubleTapAction: 'none',
    afkMode: false,
    visualHints: false,
    backgroundImageUri: null,
    backgroundDimming: 0,
  },
  controlUsage: {},
  historyEntries: [],
  onControlUse: jest.fn(),
  onHistoryEntry: jest.fn(),
  composerStore: new TerminalComposerStore(),
  onFontSizeChange: jest.fn(),
  onClose: jest.fn(),
  onStatus: jest.fn(),
};

let renderer: ReactTestRenderer;
const ui = (name: string) =>
  renderer.root.find(node => node.type === (name === 'MessageComposer' ? MockMessageComposer : name));
const button = (label: string) =>
  renderer.root.find(
    node =>
      String(node.type) === 'Button' &&
      node.props.accessibilityLabel === `terminal.${label}`,
  );

function emitKeyboard(visible: boolean) {
  act(() => publishKeyboard(visible));
}

function changeAppState(state: import('react-native').AppStateStatus) {
  act(() => {
    AppState.currentState = state;
    for (const listener of [...mockAppStateListeners.change]) listener(state);
  });
}

function focusWindow() {
  act(() => { for (const listener of [...mockAppStateListeners.focus]) listener('active'); });
}

/** Back as React Native delivers it: newest handler first. False means the app navigates. */
function pressBack() {
  let handled = false;
  act(() => { handled = [...mockBackListeners].reverse().some(listener => listener()); });
  return handled;
}

const byTestID = (testID: string) => renderer.root.findAll(node => typeof node.type === 'string' && node.props.testID === testID);

function shownMode(): TerminalInputMode {
  const shown = (['hidden', 'keys', 'compose'] as const).filter(mode => byTestID(`terminal-input-${mode}`).length);
  expect(shown).toHaveLength(1);
  return shown[0];
}

/** A tap at `ms`, at the left end of the control bar unless `x` says otherwise. */
const tap = (ms: number, x = 28) => ({ nativeEvent: { pageX: x, pageY: 800, timestamp: ms } });
let clock = 0;
function nextTap(gapMs = 1000) {
  clock += gapMs;
  return tap(clock);
}

const modeButton = (mode: TerminalInputMode) => byTestID(`terminal-mode-${mode}`)[0];

async function enter(mode: TerminalInputMode, touch = nextTap()) {
  await act(async () => modeButton(mode).props.onPress(touch));
  expect(shownMode()).toBe(mode);
}

/** `saved` is the input mode a previous run left behind. */
function mount(overrides: Partial<Props> = {}, saved?: TerminalInputMode) {
  if (saved) props.composerStore.inputMode.restore({ mode: saved, lastOpenMode: saved === 'compose' ? 'compose' : 'keys' });
  act(() => {
    renderer = create(<TerminalScreen {...props} {...overrides} />, {
      createNodeMock: element => {
        if (element.type === 'TerminalRendererHost') return terminalHandle;
        return null;
      },
    });
  });
  act(() => {
    ui('TerminalRendererHost').props.onReady();
  });
  act(() => jest.advanceTimersByTime(100));
  terminalHandle.fit.mockClear();
}

async function press(label: string) {
  await act(async () => button(label).props.onPress());
}

// Check the rendered ancestors before dispatching callbacks: invoking a callback
// alone would still pass when a native pointerEvents boundary blocks the gesture.
function expectTouchEnabled(node: ReactTestInstance) {
  expect(node.props.pointerEvents).not.toBe('box-none');
  for (let ancestor: ReactTestInstance | null = node; ancestor; ancestor = ancestor.parent) {
    expect(ancestor.props.pointerEvents ?? 'auto').not.toBe('none');
    expect(ancestor.props.pointerEvents ?? 'auto').not.toBe('box-only');
  }
}


let mockScheme: 'light' | 'dark';

beforeEach(() => {
  mockScheme = 'light';
  Platform.OS = 'android';
  props.composerStore = new TerminalComposerStore();
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockHostStatus.mockReturnValue({ state: 'connected' });
  jest.mocked(useAppGlassEnabled).mockReturnValue(false);
  mockVolumeKeyListeners.clear();
  mockAppStateListeners.change.clear();
  mockAppStateListeners.focus.clear();
  mockBackListeners.length = 0;
  mockRealPortal = false;
  mockComposerHandle.isFocused.mockReturnValue(true);
  for (const command of [terminalHandle.setKeyboardEnabled, terminalHandle.handOverKeyboard, terminalHandle.focus, terminalHandle.blur,
    mockComposerHandle.focus, mockComposerHandle.blur, jest.mocked(Keyboard.dismiss)]) command.mockReset();
  AppState.currentState = 'active';
  resetKeyboardController();
});

describe('Escape availability', () => {
  test.each(['closed', 'open', 'expanded'])('sends Escape with the composer %s without changing its draft', async state => {
    props.composerStore.restore(target.key, {
      text: 'Unsent draft', composeExpanded: state === 'expanded',
    });
    mount({}, state === 'closed' ? 'keys' : 'compose');
    const draft = props.composerStore.snapshot(target.key);

    for (const keyboardVisible of [false, true]) {
      emitKeyboard(keyboardVisible);
      const scope = state === 'expanded'
        ? ui('MessageComposer')
        : renderer.root;
      const escape = scope.find(node => String(node.type) === 'Button' && node.props.accessibilityLabel === 'terminal.escapeKey');
      expectTouchEnabled(escape);
      await act(async () => escape.props.onPress());
      expect(terminalHandle.input).toHaveBeenLastCalledWith('\u001b');
      expect(props.composerStore.snapshot(target.key)).toBe(draft);
    }
  });
});

test('a failed path retains its frame and draft, pauses input and offers explicit handoff', async () => {
  const route = { logicalId: 'B/t1/created', ticket: 'direct', attached: true, eligible: true, selected: true, forwarded: false };
  const live = { ...target, route };
  props.composerStore.setText(target.key, 'unsent draft');
  mount({ activeTarget: live, targets: [live] }, 'compose');
  const send = ui('MessageComposer').props.actions.onSend;
  const rendererHost = ui('TerminalRendererHost');
  const lost = { ...live, route: { ...route, eligible: false, selected: false } };
  const reopen = { via: 'Gateway', open: jest.fn() };
  act(() => renderer.update(<TerminalScreen {...props} activeTarget={lost} targets={[lost]} reopen={reopen} />));
  act(() => { rendererHost.props.onOfflineSnapshot(target.key, 'last frame'); });
  expect(ui('TerminalRendererHost')).toBe(rendererHost);
  expect(ui('MessageComposer').props.actions.sendDisabled).toBe(true);
  expect(send()).toBe(false);
  await press('escapeKey');
  expect(terminalHandle.input).not.toHaveBeenCalled();
  expect(props.composerStore.snapshot(target.key)).toMatchObject({ text: 'unsent draft', queue: [] });
  await press('reopenVia');
  expect(reopen.open).toHaveBeenCalledTimes(1);
  const next = { ...live, key: 'other target', route: { ...route, ticket: 'gateway', forwarded: true } };
  act(() => renderer.update(<TerminalScreen {...props} activeTarget={next} targets={[next]} />));
  expect(ui('TerminalRendererHost').props.offlineTranscript).toBe('last frame');
  expect(byTestID('terminal-reopen')).toHaveLength(0);
});

test('shows the reconnecting banner only while viewing the terminal', () => {
  const disconnected = { ...target, session: { ...target.session, status: 'disconnected' as const } };
  const screen = { ...props, activeTarget: disconnected, targets: [disconnected] };
  const banners = () => renderer.root.findAllByProps({ children: 'terminal.reconnecting' });

  mount(screen);
  expect(banners()).toHaveLength(1);
  act(() => renderer.update(<TerminalScreen {...screen} visible={false} />));
  expect(banners()).toHaveLength(0);
});

test('removes the latency banner when RTT recovers even while warning state is latched', () => {
  const warningProps = { ...props, latencyWarningActive: true };
  const banners = () => renderer.root.findAllByProps({
    accessibilityLabel: 'terminal.highLatencyA11y',
  });
  mount({ latencyWarningActive: true, latencyMs: 240 });
  expect(banners()).toHaveLength(1);

  for (const latencyMs of [7, 8]) {
    act(() => renderer.update(<TerminalScreen {...warningProps} latencyMs={latencyMs} />));
    expect(banners()).toHaveLength(0);
  }

  act(() => renderer.update(<TerminalScreen {...warningProps} latencyMs={230} />));
  expect(banners()).toHaveLength(1);
});


test('volume keys use the latest terminal action and ignore hidden terminals', () => {
  const fontPreferences = { ...props.preferences, volumeUpAction: 'font-size' as const };
  const scrollPreferences = { ...props.preferences, volumeUpAction: 'scroll' as const };
  mount({ preferences: fontPreferences });

  act(() => { for (const listener of mockVolumeKeyListeners) listener('up'); });
  expect(terminalHandle.changeFontSize).toHaveBeenCalledWith(1);

  act(() => renderer.update(<TerminalScreen {...props} preferences={scrollPreferences} />));
  act(() => { for (const listener of mockVolumeKeyListeners) listener('up'); });
  expect(terminalHandle.scroll).toHaveBeenCalledWith('up', 1);
  expect(terminalHandle.changeFontSize).toHaveBeenCalledTimes(1);

  act(() => renderer.update(<TerminalScreen {...props} visible={false} preferences={scrollPreferences} />));
  act(() => { for (const listener of mockVolumeKeyListeners) listener('up'); });
  expect(terminalHandle.scroll).toHaveBeenCalledTimes(1);
});

test('terminal keys and modifier locking give selection feedback while composer typing stays quiet', async () => {
  mount({}, 'keys');

  await press('upKey');
  expect(props.onControlUse).toHaveBeenLastCalledWith('up');
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);

  await press('ctrlModifier');
  expect(props.onControlUse).toHaveBeenLastCalledWith('ctrl');
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(2);

  act(() => { button('ctrlModifier').props.onLongPress(); });
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(3);

  await enter('compose');
  act(() => { ui('MessageComposer').props.onChangeText('hello'); });
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(3);
});

test('custom keys retain manual order and combine queued shortcuts with sticky modifiers', async () => {
  const writeToTerminal = jest.fn();
  const activeTarget = { ...target, client: { ...target.client, terminal: { writeToTerminal } } } as unknown as typeof target;
  mount({
    activeTarget,
    targets: [activeTarget],
    preferences: {
      ...props.preferences,
      toolbar: {
        full: [
          { id: '1', key: 'ctrl', mods: [], pins: [] },
          { id: '2', key: 'up', mods: ['shift'], pins: [] },
          { id: '3', key: 'up', mods: [], pins: [] },
          { id: '4', key: 'm', mods: ['alt'], pins: ['agy'] },
        ],
        hidden: [],
        tools: [{ id: '5', key: 'history', mods: [], pins: [] }],
      },
    },
  }, 'keys');
  const buttons = byTestID('terminal-input-keys')[0].findAll(node => String(node.type) === 'Button').slice(3);
  expect(buttons.map(node => node.props.accessibilityLabel)).toEqual([
    'terminal.ctrlModifier', 'Shift+↑', 'terminal.upKey', 'terminal.history',
  ]);
  expect(button('upKey').props.onLongPress).toBeUndefined();
  act(() => { ui('TerminalRendererHost').props.onProtocolStateChange(activeTarget, { kittyKeyboardReportAll: true }); });
  await press('ctrlModifier');
  await act(async () => buttons[1].props.onPress());
  const [queued] = terminalHandle.input.mock.calls[0];
  await act(async () => ui('TerminalRendererHost').props.onInput(activeTarget, queued));
  expect(writeToTerminal.mock.calls[0][1]).toBe('\u001b[1;6:1A');
  expect(button('ctrlModifier').props.accessibilityState.selected).toBe(false);
  expect(props.onControlUse).not.toHaveBeenCalled();
});

test('only modifiers still visible after agent and mode changes stay locked', async () => {
  const ctrl = { id: 'ctrl', key: 'ctrl', mods: [], pins: ['codex'] };
  const shift = { id: 'shift', key: 'shift', mods: [], pins: [] };
  const preferences = { ...props.preferences, toolbar: { full: [ctrl, shift], hidden: [], tools: [] } };
  mount({ preferences, composerAgent: 'codex' }, 'keys');
  act(() => {
    button('ctrlModifier').props.onLongPress();
    button('shiftModifier').props.onLongPress();
  });
  act(() => renderer.update(<TerminalScreen {...props} preferences={preferences} composerAgent="agy" />));
  act(() => renderer.update(<TerminalScreen {...props} preferences={preferences} composerAgent="codex" />));
  expect(button('ctrlModifier').props.accessibilityState.selected).toBe(false);
  expect(button('shiftModifier').props.accessibilityState.selected).toBe(true);
  await enter('hidden');
  expect(terminalHandle.setInputModifiers).toHaveBeenLastCalledWith(false);
});

test('reset clears the mounted learned order without reordering on each use', () => {
  mount({ controlUsage: { enter: 1 } }, 'keys');
  const first = () => byTestID('terminal-input-keys')[0]
    .findAll(node => String(node.type) === 'Button')[3].props.accessibilityLabel;
  expect(first()).toBe('terminal.enterKey');
  act(() => renderer.update(<TerminalScreen {...props} controlUsage={{ enter: 1, esc: 2 }} />));
  expect(first()).toBe('terminal.enterKey');
  act(() => renderer.update(<TerminalScreen {...props} controlUsage={{}} />));
  expect(first()).toBe('terminal.escapeKey');
});

test('Backspace repeats only while held in the active terminal', async () => {
  mount({}, 'keys');
  await press('backspaceKey');
  expect(terminalHandle.input.mock.calls).toEqual([['\u007f']]);
  const key = button('backspaceKey');
  act(() => {
    key.props.onLongPress();
    jest.advanceTimersByTime(500);
    key.props.onPressOut();
  });
  const count = terminalHandle.input.mock.calls.length;
  expect(count).toBeGreaterThan(2);
  expect(terminalHandle.input.mock.calls).toEqual(Array(count).fill(['\u007f']));
  act(() => { jest.advanceTimersByTime(500); });
  expect(terminalHandle.input).toHaveBeenCalledTimes(count);
  act(() => { key.props.onLongPress(); });
  changeAppState('background');
  act(() => { jest.advanceTimersByTime(500); });
  expect(terminalHandle.input).toHaveBeenCalledTimes(count + 1);
});

test('the terminal Paste control does nothing when the clipboard has no text', async () => {
  jest.mocked(Clipboard.getString).mockResolvedValueOnce('');
  mount({}, 'keys');
  await press('paste');
  expect(terminalHandle.paste).not.toHaveBeenCalled();
  expect(props.onHistoryEntry).not.toHaveBeenCalled();
});

test('the terminal Paste control preserves deliberately copied null text', async () => {
  jest.mocked(Clipboard.getString).mockResolvedValueOnce('null');
  mount({}, 'keys');
  await press('paste');
  expect(terminalHandle.paste).toHaveBeenCalledWith('null');
  expect(props.onHistoryEntry).toHaveBeenCalledWith('null');
});

test('Paste inserts into the open composer without sending', async () => {
  jest.mocked(Clipboard.getString).mockResolvedValueOnce('copied text');
  mount();
  await enter('compose');
  act(() => { ui('MessageComposer').props.onChangeText('Draft: '); });

  await press('paste');

  expect(props.composerStore.snapshot(target.key)).toMatchObject({ text: 'Draft: copied text', queue: [] });
  expect(mockComposerHandle.setNativeProps).toHaveBeenLastCalledWith({ text: 'Draft: copied text' });
  expect(mockComposerHandle.setSelection).toHaveBeenLastCalledWith(18, 18);
  expect(terminalHandle.paste).not.toHaveBeenCalled();
  expect(terminalHandle.submitPastes).not.toHaveBeenCalled();
  expect(props.onHistoryEntry).not.toHaveBeenCalled();
});

test.each([false, true])('completes an agent slash command and leaves it editable (expanded=%s)', async (expanded) => {
  mount({ composerAgent: 'opencode' });
  await enter('compose');
  if (expanded) await act(async () => ui('MessageComposer').props.actions.onExpand());
  const input = ui('MessageComposer');
  function type(draft: string) {
    act(() => { input.props.onChangeText(draft); });
  }
  const matches = () => renderer.root.findAll(node => String(node.type) === 'Button'
    && node.props.accessibilityLabel?.startsWith('/'));

  type('/');
  expect(matches().length).toBeGreaterThan(1);
  type('/Mo');
  expect(matches().map(node => node.props.accessibilityLabel)).toEqual(['/models']);
  act(() => { matches()[0].props.onPress(); });
  expect(matches()).toHaveLength(0);
  expect(mockComposerHandle.setNativeProps).toHaveBeenLastCalledWith({ text: '/models ' });
  expect(mockComposerHandle.setSelection).toHaveBeenLastCalledWith(8, 8);
  expect(props.composerStore.snapshot(target.key)).toMatchObject({ text: '/models ', queue: [] });
  expect(terminalHandle.submitPastes).not.toHaveBeenCalled();

  for (const draft of ['/models argument', 'try /mo', '/unknown', '/mo\n']) {
    type(draft);
    expect(matches()).toHaveLength(0);
  }
});

test('a completion tap cannot overwrite a newer draft', async () => {
  mount({ composerAgent: 'codex' });
  await enter('compose');
  act(() => { ui('MessageComposer').props.onChangeText('/mo'); });
  const select = renderer.root.findByProps({ accessibilityLabel: '/model' }).props.onPress;
  act(() => { ui('MessageComposer').props.onChangeText('/model custom'); });
  act(() => { select(); });
  expect(props.composerStore.snapshot(target.key).text).toBe('/model custom');
});

test('the terminal composer hides agent commands when the pane returns to the shell', async () => {
  mount({ composerAgent: 'codex' });
  await enter('compose');
  act(() => { ui('MessageComposer').props.onChangeText('/mo'); });
  expect(renderer.root.findByProps({ accessibilityLabel: '/model' })).toBeDefined();
  act(() => renderer.update(<TerminalScreen {...props} />));
  expect(renderer.root.findAllByProps({ accessibilityLabel: '/model' })).toHaveLength(0);
  expect(props.composerStore.snapshot(target.key).text).toBe('/mo');
});

test('Paste replaces the selected composer text', async () => {
  jest.mocked(Clipboard.getString).mockResolvedValueOnce('new');
  mount();
  await enter('compose');
  act(() => {
    ui('MessageComposer').props.onChangeText('Review old code');
    ui('MessageComposer').props.onSelectionChange({ nativeEvent: { selection: { start: 7, end: 10 } } });
  });

  await press('paste');

  expect(props.composerStore.snapshot(target.key).text).toBe('Review new code');
  expect(mockComposerHandle.setSelection).toHaveBeenLastCalledWith(10, 10);
  expect(terminalHandle.paste).not.toHaveBeenCalled();
});

test.each([false, true])('History targets the active input without closing the composer (compose=%s)', async composeOpen => {
  mount({ historyEntries: ['previous input'] }, 'keys');
  if (composeOpen) {
    await enter('compose');
    act(() => { ui('MessageComposer').props.onChangeText('Draft: '); });
  }

  await press('history');
  expect(shownMode()).toBe(composeOpen ? 'compose' : 'keys');
  await press('useHistoryEntry');

  expect(button('history').props.accessibilityState.expanded).toBe(false);
  if (composeOpen) {
    expect(props.composerStore.snapshot(target.key)).toMatchObject({ text: 'Draft: previous input', queue: [] });
    expect(mockComposerHandle.setNativeProps).toHaveBeenLastCalledWith({ text: 'Draft: previous input' });
    expect(terminalHandle.paste).not.toHaveBeenCalled();
    expect(props.onHistoryEntry).not.toHaveBeenCalled();
  } else {
    expect(terminalHandle.paste).toHaveBeenCalledWith('previous input');
    expect(props.onHistoryEntry).toHaveBeenCalledWith('previous input');
  }
  expect(terminalHandle.submitPastes).not.toHaveBeenCalled();
});

test('a pending clipboard paste cannot follow a pane switch', async () => {
  let resolve!: (value: string) => void;
  jest.mocked(Clipboard.getString).mockReturnValueOnce(new Promise<string>(accept => { resolve = accept; }));
  const other = { ...target, key: 'target-2', session: { ...target.session, terminalId: 'terminal-2' } };
  const targets = [target, other];
  mount({ targets });
  await enter('compose');
  await press('paste');
  act(() => renderer.update(<TerminalScreen {...props} targets={targets} activeTarget={other} />));
  await act(async () => resolve('old clipboard'));

  expect(props.composerStore.snapshot(target.key).text).toBe('');
  expect(props.composerStore.snapshot(other.key).text).toBe('');
  expect(terminalHandle.paste).not.toHaveBeenCalled();
});

test.each([false, true])('a pending paste targets the draft across composer toggles (initially open=%s)', async composeOpen => {
  let resolve!: (value: string) => void;
  jest.mocked(Clipboard.getString).mockReturnValueOnce(new Promise<string>(accept => { resolve = accept; }));
  mount({}, composeOpen ? 'compose' : 'keys');
  await press('paste');
  await enter(composeOpen ? 'keys' : 'compose');
  await act(async () => resolve('draft only'));

  expect(props.composerStore.snapshot(target.key).text).toBe('draft only');
  expect(shownMode()).toBe(composeOpen ? 'keys' : 'compose');
  expect(terminalHandle.paste).not.toHaveBeenCalled();
  expect(props.onHistoryEntry).not.toHaveBeenCalled();
});

test('composer reports message acceptance', async () => {
  mount();
  await enter('compose');

  act(() => {
    expect(ui('MessageComposer').props.actions.onSend()).toBe(false);
  });
  act(() => { ui('MessageComposer').props.onChangeText('hello'); });
  await act(async () => {
    expect(ui('MessageComposer').props.actions.onSend()).toBe(true);
  });

  expect(terminalHandle.submitPastes).toHaveBeenCalledTimes(1);
  expect(props.composerStore.snapshot(target.key).text).toBe('');
});

test('only the empty composer offers Enter and a stale Send cannot submit a second keystroke', async () => {
  mount();
  await enter('compose');
  const actions = () => ui('MessageComposer').props.actions;
  expect(actions()).toMatchObject({ sendIcon: 'CornerDownLeft', sendLabel: 'terminal.sendEnter' });
  await act(async () => { actions().onSend(); });
  expect(terminalHandle.input).toHaveBeenCalledWith('\r');
  act(() => { ui('MessageComposer').props.onChangeText('go'); });
  expect(actions()).toMatchObject({ sendIcon: 'ArrowUp', sendLabel: 'terminal.sendBufferedInput' });
  const send = actions().onSend;
  await act(async () => {
    expect(send()).toBe(true);
    expect(send()).toBe(false);
  });
  expect(terminalHandle.input).toHaveBeenCalledTimes(1);
  expect(actions().sendLabel).toBe('terminal.sendEnter');
  act(() => { actions().onExpand(); });
  expect(button('sendEnter').findByType('CornerDownLeft' as never)).toBeTruthy();
  act(() => { ui('MessageComposer').props.onChangeText(' '); });
  expect(button('sendBufferedInput').findByType('ArrowUp' as never)).toBeTruthy();
});

test('batched native edits submit the latest text and keep the next draft', async () => {
  mount();
  await enter('compose');
  const input = ui('MessageComposer').props;
  act(() => {
    input.onChangeText('first edit');
    input.onChangeText('latest edit');
    expect(input.actions.onSend()).toBe(true);
    input.onChangeText('next draft');
  });
  await act(async () => {});

  expect(terminalHandle.submitPastes).toHaveBeenCalledWith(target, ['latest edit'], true, expect.objectContaining({ dispatch: expect.any(Function) }));
  expect(ui('MessageComposer').props.initialValue).toBe('next draft');
  expect(props.composerStore.snapshot(target.key)).toMatchObject({ text: 'next draft', queue: [] });
});

test('a remount preserves unsent messages and rejects the old renderer permit', async () => {
  let oldPermit!: TerminalSubmissionPermitLike;
  let finishOld!: () => void;
  let finishNew!: () => void;
  terminalHandle.submitPastes
    .mockImplementationOnce(async (_target, _parts, _first, permit) => {
      oldPermit = permit;
      await new Promise<void>(resolve => { finishOld = resolve; });
      await permit.dispatch(['old screen']);
    })
    .mockImplementationOnce(async (_target, parts, _first, permit) => {
      await new Promise<void>(resolve => { finishNew = resolve; });
      await permit.dispatch([...parts]);
    });
  mount();
  await enter('compose');
  act(() => {
    ui('MessageComposer').props.onChangeText('old screen');
    ui('MessageComposer').props.actions.onSend();
  });
  await act(async () => {});
  act(() => renderer.unmount());
  mount();
  act(() => {
    ui('MessageComposer').props.onChangeText('new screen');
    ui('MessageComposer').props.actions.onSend();
  });

  await act(async () => finishOld());

  expect(terminalHandle.submitPastes).toHaveBeenCalledTimes(2);
  expect(() => oldPermit.checkActive()).toThrow();
  expect(props.composerStore.snapshot(target.key).queue.map(message => message.text)).toEqual(['old screen', 'new screen']);
  await act(async () => finishNew());
  expect(props.composerStore.snapshot(target.key).queue).toEqual([]);
  expect(jest.mocked(props.onHistoryEntry).mock.calls.map(([entry]) => entry)).toEqual(['old screen', 'new screen']);
});

test('a scrollbar drag sees native scroll updates from the same event batch', () => {
  const scrollTarget = {
    ...target,
    client: { terminal: { scrollTerminal: jest.fn(async () => '') } },
    scroll: { offset_from_bottom: 0, max_offset_from_bottom: 100, viewport_rows: 24 },
  } as unknown as Props['targets'][number];
  mount({ activeTarget: scrollTarget, targets: [scrollTarget] });
  const terminal = ui('TerminalRendererHost');
  const scrollbar = ui('OverlayScrollbar');

  act(() => {
    terminal.props.onScroll(scrollTarget, 'up', 10);
    scrollbar.props.onDragStart({ trackHeight: 400, thumbHeight: 80 });
    scrollbar.props.onDrag({ dy: -32, trackHeight: 400, thumbHeight: 80 });
    scrollbar.props.onDragEnd();
  });

  // Ten rows of scrolling plus ten rows of dragging leave 80 of 124 rows above.
  expect(ui('OverlayScrollbar').props.topPercent).toBeCloseTo(80 / 124 * 100);
});

test('draft text stays with its tab across switches and screen remounts', async () => {
  const other = { ...target, key: 'target-2', session: { ...target.session, terminalId: 'terminal-2' } };
  const targets = [target, other];
  mount({ targets });
  await enter('compose');
  act(() => { ui('MessageComposer').props.onChangeText('first tab'); });
  act(() => renderer.update(<TerminalScreen {...props} targets={targets} activeTarget={other} />));
  expect(ui('MessageComposer').props.initialValue).toBe('');
  act(() => { ui('MessageComposer').props.onChangeText('second tab'); });
  act(() => renderer.update(<TerminalScreen {...props} targets={targets} activeTarget={target} />));
  expect(ui('MessageComposer').props.initialValue).toBe('first tab');

  act(() => renderer.unmount());
  mount({ targets });
  expect(ui('MessageComposer').props.initialValue).toBe('first tab');
  expect(props.composerStore.snapshot(other.key).text).toBe('second tab');
});

describe.each(['android', 'ios'] as const)('browser foreground on %s', platform => {
  beforeEach(() => { Platform.OS = platform; });
  afterEach(async () => {
    act(() => renderer.unmount());
    await act(async () => {
      await Promise.all([...browserRegistry.entries.keys()].map(id => browserRegistry.close(id)));
    });
    Platform.OS = 'android';
  });

  test.each([
    { expanded: false },
    { expanded: true },
  ])('suspends and restores the draft without focus (expanded=$expanded)', async ({ expanded }) => {
    mockHostStatus.mockReturnValue({ state: 'disconnected' });
    mount();
    await enter('compose');
    act(() => {
      ui('MessageComposer').props.onChangeText('queued text');
      ui('MessageComposer').props.actions.onSend();
      ui('MessageComposer').props.onChangeText('unsent draft');
      props.composerStore.addAttachment(target.key, {
        id: 1, remotePath: '/remote/image.png', previewUri: 'file:///image.png', dispose: jest.fn(),
      });
    });
    if (expanded) act(() => { ui('MessageComposer').props.actions.onExpand(); });
    const input = ui('MessageComposer');
    const staleFocus = input.props.onFocus;
    const draft = props.composerStore.snapshot(target.key);
    const cancelPaste = jest.fn();
    act(() => { props.composerStore.beginImagePaste(target.key, cancelPaste); });
    const pendingDraft = props.composerStore.snapshot(target.key);
    mockComposerHandle.focus.mockClear();
    terminalHandle.focus.mockClear();
    jest.mocked(Keyboard.dismiss).mockClear();

    // The toolbar uses this same registry, including the phone-local browser.
    await act(async () => { browserRegistry.openLocal(); });
    expect(renderer.root.findAllByType(MockMessageComposer)).toHaveLength(0);
    expect(renderer.root.findAll(node => String(node.type) === 'Modal' && node.props.visible)).toHaveLength(0);
    const controls = byTestID('terminal-input-compose')[0];
    expect(controls.parent!.props.pointerEvents).toBe('none');
    expect(controls.parent!.props.accessibilityElementsHidden).toBe(true);
    // A browser input can show the shared IME while late terminal scroll events
    // are still arriving. Those events must not dismiss the browser keyboard.
    emitKeyboard(true);
    act(() => { ui('TerminalRendererHost').props.onScrollActivity(target, true); });
    act(() => { staleFocus(); jest.advanceTimersByTime(1100); });
    expect(Keyboard.dismiss).not.toHaveBeenCalled();
    expect(mockComposerHandle.focus).not.toHaveBeenCalled();
    expect(terminalHandle.focus).not.toHaveBeenCalled();
    expect(props.composerStore.snapshot(target.key)).toBe(pendingDraft);

    act(() => { browserRegistry.hide(); });
    const restored = ui('MessageComposer');
    expect(restored.props.initialValue).toBe('unsent draft');
    expect(restored.props.autoFocus).toBe(false);
    act(() => jest.advanceTimersByTime(1100));
    expect(props.composerStore.snapshot(target.key)).toBe(pendingDraft);
    expect(pendingDraft).toMatchObject({ composeExpanded: expanded, queue: draft.queue, attachments: draft.attachments });
    expect(cancelPaste).not.toHaveBeenCalled();
    expect(draft.attachments[0].dispose).not.toHaveBeenCalled();
    expect(terminalHandle.submitPastes).not.toHaveBeenCalled();
    expect(mockComposerHandle.focus).not.toHaveBeenCalled();
    expect(terminalHandle.focus).not.toHaveBeenCalled();
  });

  test('switching panes while browsing preserves independent presentations and the browser keyboard', async () => {
    const other = { ...target, key: 'target-2', session: { ...target.session, terminalId: 'terminal-2' } };
    const targets = [target, other];
    const select = (activeTarget: Props['activeTarget']) => {
      act(() => renderer.update(<TerminalScreen {...props} targets={targets} activeTarget={activeTarget} />));
    };
    mount({ targets });
    await enter('compose');
    act(() => { ui('MessageComposer').props.onChangeText('first pane'); ui('MessageComposer').props.actions.onExpand(); });
    await act(async () => { browserRegistry.openLocal(); });
    jest.mocked(Keyboard.dismiss).mockClear();
    mockComposerHandle.focus.mockClear();
    select(other);
    // A draft arriving from another app-wide flow must stay suspended too.
    act(() => props.composerStore.restore(other.key, { text: 'second pane', composeExpanded: false }));
    select(target);
    act(() => jest.advanceTimersByTime(1100));
    expect(renderer.root.findAllByType(MockMessageComposer)).toHaveLength(0);
    expect(Keyboard.dismiss).not.toHaveBeenCalled();
    expect(mockComposerHandle.focus).not.toHaveBeenCalled();

    act(() => browserRegistry.hide());
    expect(ui('MessageComposer').props.initialValue).toBe('first pane');
    expect(ui('MessageComposer').props.autoFocus).toBe(false);
    select(other);
    expect(ui('MessageComposer').props.initialValue).toBe('second pane');
    expect(ui('MessageComposer').props.autoFocus).toBe(false);
  });
});

describe('composer across tabs and visits', () => {
  const other = { ...target, key: 'target-2', session: { ...target.session, terminalId: 'terminal-2' } };
  const targets = [target, other];
  const select = (next: Props['activeTarget']) => {
    act(() => renderer.update(<TerminalScreen {...props} targets={targets} activeTarget={next} />));
  };

  test.each([false, true])('hiding and remounting preserve the composer without keyboard focus (expanded=%s)', async expanded => {
    mount({ targets });
    await enter('compose');
    if (expanded) await act(async () => ui('MessageComposer').props.actions.onExpand());
    act(() => renderer.update(<TerminalScreen {...props} targets={targets} visible={false} />));
    mockComposerHandle.focus.mockClear();
    select(target);
    expect(ui('MessageComposer').props.autoFocus).toBe(false);
    act(() => jest.advanceTimersByTime(100));
    expect(mockComposerHandle.focus).not.toHaveBeenCalled();
    act(() => renderer.unmount());
    mount({ targets });
    expect(ui('MessageComposer').props.autoFocus).toBe(false);
    expect(props.composerStore.snapshot(target.key)).toMatchObject({ composeExpanded: expanded });
    expect(mockComposerHandle.focus).not.toHaveBeenCalled();
  });

  test.each([[false, false], [false, true], [true, false], [true, true]])('late disk restoration updates the native draft and leaves the keyboard as the user had it (expanded=%s, focused=%s)', async (expanded, focused) => {
    mount({ targets });
    await enter('compose');
    if (!focused) act(() => { ui('MessageComposer').props.onBlur(); });
    mockComposerHandle.focus.mockClear();
    act(() => props.composerStore.restore(target.key, { text: 'restored from disk', composeExpanded: expanded }));
    const input = ui('MessageComposer');
    expect(input.props.initialValue).toBe('restored from disk');
    expect(input.props.autoFocus).toBe(focused);
    act(() => jest.advanceTimersByTime(100));
    expect(mockComposerHandle.focus).toHaveBeenCalledTimes(0);
  });


});

test('unqueue restores text and attachments into the current draft', async () => {
  mockHostStatus.mockReturnValue({ state: 'disconnected' });
  const offline = { ...target, session: { ...target.session, status: 'disconnected' as const } };
  const dispose = jest.fn();
  props.composerStore.setText(target.key, 'queued text');
  props.composerStore.addAttachment(target.key, { id: 1, remotePath: '/remote/file', previewUri: null, dispose });
  mount({ activeTarget: offline, targets: [offline] });
  await enter('compose');
  act(() => { expect(ui('MessageComposer').props.actions.onSend()).toBe(true); });
  expect(terminalHandle.submitPastes).not.toHaveBeenCalled();
  expect(props.composerStore.snapshot(target.key)).toMatchObject({ text: '', attachments: [], queue: [expect.anything()] });
  act(() => { ui('MessageComposer').props.onChangeText('new draft'); });

  await press('unqueue');

  expect(ui('MessageComposer').props.initialValue).toBe('queued text\nnew draft');
  expect(mockComposerHandle.setNativeProps).toHaveBeenLastCalledWith({ text: 'queued text\nnew draft' });
  expect(props.composerStore.snapshot(target.key)).toMatchObject({ queue: [], attachments: [expect.objectContaining({ remotePath: '/remote/file' })] });
  expect(dispose).not.toHaveBeenCalled();
  await press('removeAttachment');
  expect(props.composerStore.snapshot(target.key).attachments).toEqual([]);
  expect(dispose).toHaveBeenCalledTimes(1);
});

function pendingImageUpload() {
  let resolve!: (attachment: { remotePath: string; previewUri: string; dispose: () => void }) => void;
  const result = new Promise<{ remotePath: string; previewUri: string; dispose: () => void }>(accept => { resolve = accept; });
  const cancel = jest.fn();
  const dispose = jest.fn();
  jest.mocked(uploadPastedComposerImage).mockReturnValue({ result, cancel });
  return { resolve: () => resolve({ remotePath: '/remote/photo.png', previewUri: 'file:///photo.png', dispose }), cancel, dispose };
}
const pastedImage = { uri: 'file:///clipboard/photo.png', name: 'photo.png', mimeType: 'image/png' };

test('pasting an image in a forwarded terminal never uploads it to the gateway', async () => {
  const onImagePasteBlocked = jest.fn();
  mount({ onImagePasteBlocked });
  await enter('compose');
  act(() => { ui('MessageComposer').props.onImagePaste(pastedImage); });
  expect(onImagePasteBlocked).toHaveBeenCalledTimes(1);
  expect(uploadPastedComposerImage).not.toHaveBeenCalled();
});

test.each([false, true])('the composer shows byte progress and cancels just the selected upload (expanded=%s)', async expanded => {
  const upload = pendingImageUpload();
  mount();
  await enter('compose');
  if (expanded) act(() => { ui('MessageComposer').props.actions.onExpand(); });
  const input = () => ui('MessageComposer');
  act(() => { input().props.onImagePaste(pastedImage); });
  act(() => { input().props.onChangeText('Keep this draft'); });
  const progress = jest.mocked(uploadPastedComposerImage).mock.lastCall?.[2];
  act(() => progress?.({ transferId: 'photo', bytesTransferred: 64, totalBytes: 100, state: 'running', rateCalculating: false }));
  const ring = renderer.root.findByProps({ accessibilityRole: 'progressbar', accessibilityLabel: 'photo.png' });
  expect(ring.props.accessibilityValue.now).toBe(64);
  expect(renderer.root.findAll(node => node.props.children === '64%')).toHaveLength(0);
  act(() => { renderer.root.findByProps({ accessibilityLabel: 'attachments.cancel, photo.png' }).props.onPress(); });
  expect(upload.cancel).toHaveBeenCalledTimes(1);
  await act(async () => upload.resolve());
  expect(upload.dispose).toHaveBeenCalledTimes(1);
  expect(props.composerStore.snapshot(target.key)).toMatchObject({ text: 'Keep this draft', attachments: [] });
});

test('image paste previews and sends an attachment', async () => {
  const upload = pendingImageUpload();
  mount();
  await enter('compose');
  act(() => { ui('MessageComposer').props.onImagePaste(pastedImage); });
  expect(ui('MessageComposer').props.actions.sendDisabled).toBe(true);
  act(() => { expect(ui('MessageComposer').props.actions.onSend()).toBe(false); });
  expect(terminalHandle.submitPastes).not.toHaveBeenCalled();
  await act(async () => upload.resolve());
  expect(ui('MessageComposer').props.actions.sendDisabled).toBe(false);
  expect(ui('Image').props.source).toEqual({ uri: 'file:///photo.png' });
  await act(async () => { expect(ui('MessageComposer').props.actions.onSend()).toBe(true); });
  expect(terminalHandle.submitPastes).toHaveBeenCalledWith(target, ['/remote/photo.png'], true, expect.objectContaining({ dispatch: expect.any(Function) }));
  expect(upload.dispose).toHaveBeenCalledTimes(1);
});

test('an image pasted before switching terminals stays with the original draft', async () => {
  const upload = pendingImageUpload();
  const other = { ...target, key: 'target-2', session: { ...target.session, terminalId: 'terminal-2' } };
  const targets = [target, other];
  mount({ targets });
  await enter('compose');
  act(() => { ui('MessageComposer').props.onImagePaste(pastedImage); });
  act(() => renderer.update(<TerminalScreen {...props} targets={targets} activeTarget={other} />));
  await act(async () => upload.resolve());
  expect(renderer.root.findAll(node => String(node.type) === 'Image')).toHaveLength(0);
  expect(upload.dispose).not.toHaveBeenCalled();
  act(() => renderer.update(<TerminalScreen {...props} targets={targets} activeTarget={target} />));
  expect(ui('Image').props.source).toEqual({ uri: 'file:///photo.png' });
});

test.each(['remove-target', 'unmount'])('image upload is cancelled on %s and its late preview is discarded', async cleanup => {
  const upload = pendingImageUpload();
  mount();
  await enter('compose');
  act(() => { ui('MessageComposer').props.onImagePaste(pastedImage); });
  act(() => {
    if (cleanup === 'unmount') renderer.unmount();
    else renderer.update(<TerminalScreen {...props} activeTarget={null} targets={[]} />);
  });
  expect(upload.cancel).toHaveBeenCalledTimes(1);
  await act(async () => upload.resolve());
  expect(upload.dispose).toHaveBeenCalledTimes(1);
});

test('the expanded composer handles image paste and waits for its upload', async () => {
  const upload = pendingImageUpload();
  mount();
  await enter('compose');
  await act(async () => ui('MessageComposer').props.actions.onExpand());
  act(() => { ui('MessageComposer').props.onImagePaste(pastedImage); });
  expect(button('sendBufferedInput').props.disabled).toBe(true);
  await act(async () => upload.resolve());
  expect(button('sendBufferedInput').props.disabled).toBe(false);
  expect(ui('MessageComposer').props.actions.sendIcon).toBe('ArrowUp');
  expect(ui('Image').props.source).toEqual({ uri: 'file:///photo.png' });
});

test('attachments use the expanded composer as their blur source and reset to navigation when collapsed', async () => {
  const onRequestAttachment = jest.fn();
  mount({ onRequestAttachment });
  await enter('compose');
  act(() => { ui('MessageComposer').props.actions.onAttach(); });
  expect(onRequestAttachment).toHaveBeenLastCalledWith();

  await act(async () => ui('MessageComposer').props.actions.onExpand());
  const capture = ui('GlassOverlayHost');
  const attachButton = ui('MessageComposer').find(node => node.props.accessibilityLabel === 'terminal.attach');
  act(() => { attachButton.props.onPress(); });
  expect(onRequestAttachment).toHaveBeenLastCalledWith(capture.props.blurTarget);

  await press('collapseComposer');
  act(() => { ui('MessageComposer').props.actions.onAttach(); });
  expect(onRequestAttachment).toHaveBeenLastCalledWith();
});

test.each(['android', 'ios'] as const)('the expanded composer stays opaque with glass enabled on %s', async platform => {
  Platform.OS = platform;
  jest.mocked(useAppGlassEnabled).mockReturnValue(true);
  mount();
  await enter('compose');
  await act(async () => ui('MessageComposer').props.actions.onExpand());
  expect(ui('GlassOverlayHost').findByType('View' as never).props.className).toContain('bg-terminal-canvas');
  expect(ui('MessageComposer').props.inputClassName).toContain('text-terminal-text');

  act(() => renderer.update(<TerminalScreen {...props} visible={false} />));
  expect(renderer.root.findAllByType(MockMessageComposer)).toHaveLength(0);
});

afterEach(() => {
  act(() => renderer?.unmount());
  jest.clearAllTimers();
  jest.useRealTimers();
});

let mockXrSize: { width: number; height: number; tracking?: boolean; calibrated?: boolean } | null = null;
jest.mock('../src/hooks/usePresentationSize', () => ({ usePresentationSize: () => mockXrSize }));

test('the composer portal follows live appearance changes without replacing the draft input', () => {
  props.composerStore.restore(target.key, { text: 'Unsent draft', composeExpanded: true });
  mount({}, 'compose');
  const composer = ui('MessageComposer');
  const portal = () => ui('Portal').props.children.props;
  expect(portal().className).toContain('terminal-light');
  expect(composer.props.placeholderTextColor).toBe(terminalPalettes.light.muted);
  mockScheme = 'dark';
  act(() => renderer.update(<TerminalScreen {...props} />));
  expect(ui('MessageComposer')).toBe(composer);
  expect(portal().className).toContain('terminal-dark');
  expect(composer.props.actions.actionColor).toBe(terminalPalettes.dark.text);
  expect(composer.props.initialValue).toBe('Unsent draft');
});

test('motion mode crops the shell only and offers bottom calibration', () => {
  const original = Platform.OS;
  Platform.OS = 'android';
  mockXrSize = { width: 640, height: 720, tracking: true };
  try {
    mount();
    expect(ui('TerminalRendererHost').parent!.props.nativeID).toBe('whip-panning-viewport');
    const keyLabels = () => byTestID('terminal-key-row')[0]
      .findAll(node => String(node.type) === 'Button' && !node.props.testID?.startsWith('terminal-mode-')).map(node => node.props.accessibilityLabel);
    expect(keyLabels()[0]).toBe('Set bottom here');
    mockXrSize = { ...mockXrSize, calibrated: true };
    act(() => renderer.update(<TerminalScreen {...props} visible />));
    expect(keyLabels().length).toBeGreaterThan(1);
    expect(keyLabels().at(-1)).toBe('Set bottom here');
  } finally {
    Platform.OS = original;
    mockXrSize = null;
  }
});

test('an exiting terminal releases native input before unmount without changing the saved mode', () => {
  mount({}, 'keys');
  terminalHandle.blur.mockClear();
  terminalHandle.setKeyboardEnabled.mockClear();
  jest.mocked(Keyboard.dismiss).mockClear();
  props.composerStore.dismissInput('other-terminal');
  expect(terminalHandle.blur).not.toHaveBeenCalled();
  props.composerStore.dismissInput(target.key);
  expect(terminalHandle.setKeyboardEnabled).toHaveBeenCalledWith(false);
  expect(terminalHandle.blur).toHaveBeenCalledTimes(1);
  expect(Keyboard.dismiss).toHaveBeenCalledTimes(1);
  expect(props.composerStore.inputMode.snapshot().mode).toBe('keys');
});

test('XR Back dismisses the IME and exits to Herd without closing the terminal', () => {
  const onXrExit = jest.fn();
  const onClose = jest.fn();
  mockXrSize = { width: 640, height: 360 };
  try {
    mount({ onXrExit, onClose });
    const back = () => ui('TerminalRendererHost').props.onInputBack as (() => void) | undefined;
    expect(back()).toBeUndefined();
    emitKeyboard(true);
    terminalHandle.blur.mockClear();
    jest.mocked(Keyboard.dismiss).mockClear();
    act(() => back()?.());
    expect(terminalHandle.blur).toHaveBeenCalled();
    expect(Keyboard.dismiss).toHaveBeenCalled();
    expect(onXrExit).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    mockXrSize = null;
    act(() => renderer.update(<TerminalScreen {...props} onXrExit={onXrExit} />));
    expect(back()).toBeUndefined();
    expect(props.composerStore.inputMode.snapshot().mode).toBe('hidden');
  } finally {
    mockXrSize = null;
  }
});

test('a fresh full-screen shell clears the Android cutout and the unfolded screen edge without lifting the prompt', () => {
  const top = () => renderer.root.findByType('View' as never).props.style?.marginTop ?? 0;
  const canvas = () => ui('TerminalRendererHost').parent!.props.style.transform[0].translateY;
  try {
    mockSafeAreaTop = 32;
    mount({}, 'keys');
    emitKeyboard(true);
    expect(top()).toBe(32);
    expect(canvas()).toBe(0);
    act(() => { ui('TerminalRendererHost').props.onCursorGeometry(target, 18, screenHeight - top()); });
    expect(canvas()).toBe(0);

    mockSafeAreaTop = 0;
    act(() => renderer.update(<TerminalScreen {...props} sidebarWidth={280} />));
    expect(top()).toBeGreaterThan(0);
    expect(canvas()).toBe(0);

    mockSafeAreaTop = 32;
    mockXrSize = { width: 640, height: 360 };
    act(() => renderer.update(<TerminalScreen {...props} />));
    expect(top()).toBe(0);
    mockXrSize = null;
    act(() => renderer.update(<TerminalScreen {...props} preferences={{ ...props.preferences, fullscreen: false }} />));
    expect(top()).toBe(0);
    Platform.OS = 'ios';
    act(() => renderer.update(<TerminalScreen {...props} />));
    expect(top()).toBe(0);
  } finally {
    mockSafeAreaTop = 0;
    mockXrSize = null;
    Platform.OS = 'android';
  }
});

test('XR fits the actual display, refocuses after IME dismissal and restores phone controls', () => {
  mockXrSize = { width: 640, height: 360 };
  try {
    mount();
    const host = () => ui('TerminalRendererHost');
    expect(host().props.xrActive).toBe(true);
    expect(renderer.root.findByType('View' as never).props.className).toContain('terminal-dark');
    expect(host().props.visualViewport.insets).toEqual({ top: 0, bottom: 0 });
    expect(host().parent!.props.style[1]).toMatchObject(mockXrSize);
    expect(modeButton('keys').props.accessibilityState.selected).toBe(true);
    act(() => jest.advanceTimersByTime(200));
    expect(terminalHandle.focus).toHaveBeenCalled();
    emitKeyboard(true);
    terminalHandle.focus.mockClear();
    emitKeyboard(false);
    act(() => jest.advanceTimersByTime(200));
    expect(terminalHandle.focus).toHaveBeenCalled();
    mockXrSize = null;
    act(() => renderer.update(<TerminalScreen {...props} visible />));
    expect(host().props.xrActive).toBe(false);
    expect(renderer.root.findByType('View' as never).props.className).toContain('terminal-light');
    expect(modeButton('hidden').props.accessibilityState.selected).toBe(true);
  } finally {
    mockXrSize = null;
  }
});

test.each(['android', 'ios'] as const)('only the active Android viewport is presented on %s', async platform => {
  const previous = Platform.OS;
  try {
    Platform.OS = platform;
    mount();
    const marked = () => renderer.root.findAllByProps({ nativeID: 'whip-external-viewport' });
    const canvas = ui('TerminalRendererHost').parent!;
    expect(marked()).toEqual(platform === 'android' ? [canvas] : []);
    await enter('compose');
    expect(marked()).toEqual(platform === 'android' ? [canvas] : []);
    expect(ui('TerminalRendererHost').parent).toBe(canvas);
    act(() => renderer.update(<TerminalScreen {...props} visible={false} />));
    expect(marked()).toHaveLength(0);
  } finally {
    Platform.OS = previous;
  }
});


test('terminal search shares four-result pages, direct selection, and stale-result handling', async () => {
  mount({}, 'keys');
  await press('find');
  act(() => { ui('Input').props.onChangeText('needle'); });
  const matches = Array.from({ length: 6 }, (_, index) => ({ before: `${index} `, matched: 'needle', after: '', leading: false, trailing: false }));
  act(() => { ui('TerminalRendererHost').props.onSearchResult({ query: 'needle', caseSensitive: false, regex: false, matches, index: 0, invalid: false, truncated: false }); });
  const results = () => renderer.root.findAll(node => String(node.type) === 'Pressable' && node.props.accessibilityLabel?.startsWith('Result '));
  const searchButton = (label: string) => renderer.root.find(node => String(node.type) === 'Button' && node.props.accessibilityLabel === label);
  expect(results()).toHaveLength(4);
  act(() => { results()[2].props.onPress(); });
  expect(terminalHandle.search).toHaveBeenLastCalledWith('needle', false, false, 0, 2);
  act(() => { searchButton('Next results page').props.onPress(); });
  expect(terminalHandle.search).toHaveBeenLastCalledWith('needle', false, false, 0, 4);
  act(() => { ui('TerminalRendererHost').props.onSearchResult({ query: 'needle', caseSensitive: false, regex: false, matches, index: 4, invalid: false, truncated: false }); });
  expect(results()).toHaveLength(2);
  expect(results()[0].props.accessibilityLabel).toMatch(/^Result 5:/);
  act(() => { searchButton('Match case').props.onPress(); });
  expect(terminalHandle.search).toHaveBeenLastCalledWith('needle', true, false, 0);
  expect(results()).toHaveLength(0);
  expect(searchButton('Next match').props.disabled).toBe(true);
});


describe.each(['android', 'ios'] as const)(
  '%s terminal composer keyboard',
  platform => {
    beforeEach(() => {
      Platform.OS = platform;
    });


    test('terminal scrollback and scrollbar stay interactive while composer owns the keyboard', async () => {
      const scrollTerminal = jest.fn(async () => '');
      const scrollTarget = {
        ...target,
        client: { terminal: { scrollTerminal } },
        scroll: { offset_from_bottom: 0, max_offset_from_bottom: 100, viewport_rows: 24 },
      } as unknown as Props['targets'][number];
      mount({ activeTarget: scrollTarget, targets: [scrollTarget] });
      await enter('keys');
      await enter('compose');
      emitKeyboard(true);
      act(() => jest.advanceTimersByTime(100));
      terminalHandle.focus.mockClear();
      mockComposerHandle.blur.mockClear();
      jest.mocked(Keyboard.dismiss).mockClear();

      const terminal = ui('TerminalRendererHost');
      expectTouchEnabled(terminal);
      const scrollbar = ui('OverlayScrollbar');
      expectTouchEnabled(scrollbar);
      const cursorBottom = screenHeight - 20;
      const measuredComposerHeight = 112;
      act(() => {
        ui('MessageComposer').parent!.props.onLayout({ nativeEvent: { layout: { height: measuredComposerHeight } } });
        terminal.props.onCursorGeometry(scrollTarget, cursorBottom, screenHeight);
      });
      const composerTop = screenHeight - ui('MessageComposer').parent!.props.style.bottom - measuredComposerHeight;
      const translateY: number = terminal.parent!.props.style.transform[0].translateY;
      expect(cursorBottom + translateY).toBeLessThan(composerTop);
      expect(terminal.props.visualViewport.geometryBottomInset).toBe(0);
      expect(terminalHandle.fit).not.toHaveBeenCalled();
      const previousTop = scrollbar.props.topPercent;
      const latestButtons = () => renderer.root.findAll(
        node => node.props.accessibilityLabel === 'Jump to latest terminal output',
      );
      expect(latestButtons()).toHaveLength(0);
      act(() => { terminal.props.onVisualScrollState(scrollTarget, false); });
      expect(latestButtons()).toHaveLength(1);
      act(() => {
        terminal.props.onScrollActivity(scrollTarget, true);
        jest.advanceTimersByTime(SCROLL_IDLE_MS);
      });
      expect(latestButtons()).toHaveLength(0);
      act(() => { terminal.props.onScroll(scrollTarget, 'up', 10); });
      expect(ui('OverlayScrollbar').props.topPercent).toBeLessThan(previousTop);
      act(() => {
        terminal.props.onScrollActivity(scrollTarget, false);
        jest.advanceTimersByTime(SCROLL_IDLE_MS - 1);
      });
      expect(latestButtons()).toHaveLength(0);
      act(() => { jest.advanceTimersByTime(1); });
      expect(latestButtons()).toHaveLength(1);
      act(() => {
        scrollbar.props.onDragStart({ trackHeight: 400, thumbHeight: 80 });
        scrollbar.props.onDrag({ dy: -32, trackHeight: 400, thumbHeight: 80 });
      });
      expect(latestButtons()).toHaveLength(0);
      act(() => {
        scrollbar.props.onDragEnd();
        jest.advanceTimersByTime(SCROLL_IDLE_MS);
      });
      expect(latestButtons()).toHaveLength(1);
      act(() => { terminal.props.onVisualScrollState(scrollTarget, true); });
      expect(latestButtons()).toHaveLength(0);
      expect(scrollTerminal).toHaveBeenCalledWith('terminal-1', 'up', 10);
      expect(terminalHandle.handOverKeyboard).toHaveBeenCalledTimes(1);
      // Native input was given up after it was last enabled, and never asked for again.
      expect(terminalHandle.handOverKeyboard.mock.invocationCallOrder[0])
        .toBeGreaterThan(terminalHandle.setKeyboardEnabled.mock.invocationCallOrder.at(-1)!);
      expect(terminalHandle.focus).not.toHaveBeenCalled();
      expect(mockComposerHandle.blur).not.toHaveBeenCalled();
      expect(Keyboard.dismiss).not.toHaveBeenCalled();

      await enter('keys');
      expectTouchEnabled(terminal);
      expectTouchEnabled(ui('OverlayScrollbar'));
      expect(terminalHandle.setKeyboardEnabled).toHaveBeenLastCalledWith(true);
    });

    test.each([1, 2])('composer hides the %s-pane rail while typing and restores it immediately on dismissal', async paneCount => {
      const sessionChromeInset = terminalSessionChromeHeight(paneCount);
      const onControlBarHeightChange = jest.fn();
      mount({ sessionChromeInset, onControlBarHeightChange });
      await enter('compose');
      expect(ui('MessageComposer').parent?.props.style.bottom).toBe(
        controlBarHeight + sessionChromeInset,
      );
      emitKeyboard(true);
      expect(ui('MessageComposer').parent?.props.style.bottom).toBe(
        controlBarHeight + keyboardHeight,
      );
      expect(onControlBarHeightChange).toHaveBeenLastCalledWith(controlBarHeight);
      expect(ui('MessageComposer').parent?.props.style.bottom).toBe(
        controlBarHeight + keyboardHeight,
      );

      const measuredControlHeight = controlBarHeight + 8;
      const measuredComposerHeight = 102;
      act(() => {
        renderer.root.findByProps({ className: 'absolute inset-x-0 bottom-0 z-30' })
          .props.onLayout({ nativeEvent: { layout: { height: measuredControlHeight } } });
        ui('MessageComposer').parent?.props.onLayout({
          nativeEvent: { layout: { height: measuredComposerHeight } },
        });
      });
      expect(ui('MessageComposer').parent?.props.style.bottom).toBe(
        measuredControlHeight + keyboardHeight,
      );
      expect(onControlBarHeightChange).toHaveBeenLastCalledWith(measuredControlHeight);

      // Native dismissal frames arrive before the JS keyboardDidHide event.
      act(() => moveKeyboard(0));
      expect(ui('MessageComposer').parent?.props.style.bottom).toBe(
        measuredControlHeight + sessionChromeInset,
      );
      emitKeyboard(false);
      expect(onControlBarHeightChange).toHaveBeenLastCalledWith(measuredControlHeight);
      act(() => jest.advanceTimersByTime(100));
      expect(terminalHandle.fit).not.toHaveBeenCalled();
    });

    test('returning from another app restores composer and controls even when the keyboard hide was missed', async () => {
      const sessionChromeInset = terminalSessionChromeHeight(2);
      mount({ sessionChromeInset });
      await enter('compose');
      emitKeyboard(true);
      const controls = () => renderer.root.findByProps({ className: 'absolute inset-x-0 bottom-0 z-30' }).props.style.transform[0].translateY;
      expect(controls()).toBe(-keyboardHeight);
      changeAppState('background');
      expect(mockComposerHandle.blur).not.toHaveBeenCalled();
      // No keyboardDidHide arrives while another app owns the window.
      act(() => endKeyboard(true, keyboardOcclusion));
      changeAppState('active');
      focusWindow();
      expect(mockComposerHandle.focus).not.toHaveBeenCalled();
      expect(controls()).toBeCloseTo(0);
      expect(ui('MessageComposer').parent?.props.style.bottom).toBe(controlBarHeight + sessionChromeInset);

      // The stale controller cache must not leave closing the composer waiting
      // for a hide event from a keyboard that is no longer on screen.
      await enter('hidden');
      expect(renderer.root.findAllByType(MockMessageComposer)).toHaveLength(0);

      await enter('compose');
      emitKeyboard(true);
      expect(controls()).toBe(-keyboardHeight);
      expect(ui('MessageComposer').parent?.props.style.bottom).toBe(controlBarHeight + keyboardHeight);
    });

    test('plain terminal scrollback fills the space behind the rail and controls', () => {
      const scrollTarget = {
        ...target,
        scroll: { offset_from_bottom: 0, max_offset_from_bottom: 100, viewport_rows: 40 },
      };
      mount({ activeTarget: scrollTarget, targets: [scrollTarget], sessionChromeInset: terminalSessionChromeHeight(2) });
      const terminal = ui('TerminalRendererHost');
      const canvas = () => terminal.parent!.props.style.transform[0].translateY;

      // A prompt near the bottom used to lift the entire WebView, leaving a
      // blank strip where history should pass behind the floating controls.
      act(() => { terminal.props.onCursorGeometry(scrollTarget, 780, screenHeight); });
      expect(canvas()).toBe(0);
      act(() => { terminal.props.onScroll(scrollTarget, 'up', 4); });
      act(() => { terminal.props.onCursorGeometry(scrollTarget, null, screenHeight); });
      expect(canvas()).toBe(0);
      act(() => { terminal.props.onScroll(scrollTarget, 'down', 4); });
      act(() => { terminal.props.onCursorGeometry(scrollTarget, 780, screenHeight); });
      expect(canvas()).toBe(0);
      expect(terminal.props.visualViewport.geometryBottomInset).toBe(0);
      expect(terminalHandle.fit).not.toHaveBeenCalled();
    });

    test.each([
      ['alternate', 1], ['alternate', 2], ['agent', 1], ['agent', 2],
    ] as const)('dismissal keeps a %s TUI above the %s-pane rail before the JS hide event', async (application, paneCount) => {
      const sessionChromeInset = terminalSessionChromeHeight(paneCount);
      const restingClearance = controlBarHeight + sessionChromeInset;
      mount({ sessionChromeInset, composerAgent: application === 'agent' ? 'codex' : null });
      if (application === 'alternate') {
        act(() => { ui('TerminalRendererHost').props.onBufferModeChange(target, true); });
      }
      const canvas = (): number => ui('TerminalRendererHost').parent!.props.style.transform[0].translateY;
      const restingInsets = { top: sessionChromeInset / 2, bottom: restingClearance };

      // Cover both an untouched grid and a WebView already pulled to its bottom boundary.
      for (const boundaryReveal of [0, restingClearance]) {
        const inputBottom = 780 - boundaryReveal;
        act(() => { ui('TerminalRendererHost').props.onCursorGeometry(target, inputBottom, screenHeight); });
        const restingOffset = canvas();
        expect(inputBottom + restingOffset).toBeLessThanOrEqual(screenHeight - restingClearance);
        await enter('keys');
        emitKeyboard(true);
        expect(ui('TerminalRendererHost').props.visualViewport.insets).toEqual(restingInsets);
        await enter('hidden');
        let previousBottom = inputBottom + canvas();
        for (const height of [300, 240, 180, 120, 70, 35, 34, 1, 0]) {
          act(() => moveKeyboard(height));
          const nextBottom = inputBottom + canvas();
          expect(nextBottom).toBeGreaterThanOrEqual(previousBottom);
          expect(nextBottom).toBeLessThanOrEqual(screenHeight - restingClearance);
          previousBottom = nextBottom;
        }
        expect(canvas()).toBe(restingOffset);
        // Neither a delayed hide commit nor the resulting WebView props can move it again.
        act(() => commitKeyboardState(false, keyboardOcclusion));
        expect(canvas()).toBe(restingOffset);
        expect(ui('TerminalRendererHost').props.visualViewport.insets).toEqual(restingInsets);
      }
      expect(terminalHandle.fit).not.toHaveBeenCalled();
    });

    test('toggling the keyboard restores controls and canvas when hidden events retain the IME height', async () => {
      mount();
      const canvas = (): number => ui('TerminalRendererHost').parent!.props.style.transform[0].translateY;
      const controls = (): number => renderer.root.findByProps({ className: 'absolute inset-x-0 bottom-0 z-30' }).props.style.transform[0].translateY;
      act(() => { ui('TerminalRendererHost').props.onCursorGeometry(target, 780, screenHeight); });
      const restingOffset = canvas();
      for (const animationEndReceived of [true, false]) {
        await enter('keys');
        emitKeyboard(true);
        expect(controls()).toBe(-keyboardHeight);
        expect(780 + canvas() + TERMINAL_CURSOR_CLEARANCE).toBe(screenHeight - keyboardHeight - controlBarHeight);
        await enter('hidden');
        if (animationEndReceived) {
          act(() => endKeyboard(false, keyboardOcclusion));
          expect(controls()).toBeCloseTo(0);
          expect(canvas()).toBe(restingOffset);
        }
        act(() => commitKeyboardState(false, keyboardOcclusion));
        expect(controls()).toBeCloseTo(0);
        expect(canvas()).toBe(restingOffset);
      }
      expect(terminalHandle.fit).not.toHaveBeenCalled();
    });

    test('the direct keyboard shifts the canvas to keep the reported input region visible without fitting', async () => {
      const onControlBarHeightChange = jest.fn();
      mount({ onControlBarHeightChange });
      const terminal = ui('TerminalRendererHost');
      expect(terminal.parent?.props.collapsable).toBe(false);
      await enter('keys');
      emitKeyboard(true);
      expect(onControlBarHeightChange).toHaveBeenLastCalledWith(controlBarHeight);
      expect(ui('TerminalRendererHost').parent?.props.style).toEqual({ transform: [{ translateY: 0 }] });
      const cursorBottom = 700;
      act(() => { void ui('TerminalRendererHost').props.onCursorGeometry(target, cursorBottom, screenHeight); });
      const cursorShift = cursorBottom + TERMINAL_CURSOR_CLEARANCE
        - (screenHeight - keyboardHeight - controlBarHeight);
      expect(ui('TerminalRendererHost').parent?.props.style).toEqual({
        transform: [{ translateY: -cursorShift }],
      });
      // Repeated show events measure the stationary outer viewport.
      emitKeyboard(true);
      expect(ui('TerminalRendererHost').parent?.props.style).toEqual({
        transform: [{ translateY: -cursorShift }],
      });
      act(() => jest.advanceTimersByTime(100));
      expect(terminalHandle.fit).not.toHaveBeenCalled();
      await enter('hidden');
      expect(ui('TerminalRendererHost').parent?.props.style).toEqual({
        transform: [{ translateY: -cursorShift }],
      });
      emitKeyboard(false);
      expect(ui('TerminalRendererHost').parent?.props.style).toEqual({ transform: [{ translateY: 0 }] });
      expect(onControlBarHeightChange).toHaveBeenLastCalledWith(controlBarHeight);
      act(() => jest.advanceTimersByTime(100));
      expect(ui('TerminalRendererHost')).toBe(terminal);
      expect(terminalHandle.fit).not.toHaveBeenCalled();
      act(() => renderer.update(<TerminalScreen {...props} visible={false} />));
    });

    test('jump to latest stays just above the controls as the keyboard and terminal canvas move', async () => {
      const sessionChromeInset = terminalSessionChromeHeight(2);
      mount({ sessionChromeInset });
      const terminal = ui('TerminalRendererHost');
      act(() => { terminal.props.onVisualScrollState(target, false); });
      const latest = renderer.root.findByProps({ accessibilityLabel: 'Jump to latest terminal output' });
      const latestBottom = () => {
        const buttonBottom: number = latest.props.style[0]?.bottom ?? 0;
        const parentStyle: { bottom?: number; transform?: [{ translateY: number }] } = latest.parent!.props.style;
        return buttonBottom + (parentStyle.bottom ?? 0) - (parentStyle.transform?.[0].translateY ?? 0);
      };
      const restingBottom = controlBarHeight + sessionChromeInset + TERMINAL_FLOATING_ACTION_GAP;
      const keyboardBottom = controlBarHeight + keyboardHeight + TERMINAL_FLOATING_ACTION_GAP;
      expect(latestBottom()).toBe(restingBottom);

      await enter('keys');
      emitKeyboard(true);
      expect(latestBottom()).toBe(keyboardBottom);
      act(() => { terminal.props.onCursorGeometry(target, 780, screenHeight); });
      expect(terminal.parent!.props.style.transform[0].translateY).toBeLessThan(0);
      expect(latestBottom()).toBe(keyboardBottom);
      act(() => { terminal.props.onCursorGeometry(target, null, screenHeight); });
      expect(latestBottom()).toBe(keyboardBottom);

      const intermediateHeight = 150;
      act(() => moveKeyboard(intermediateHeight));
      expect(latestBottom()).toBe(keyboardBottom - (keyboardOcclusion - intermediateHeight));
      act(() => endKeyboard(false));
      expect(latestBottom()).toBe(restingBottom);
      act(() => commitKeyboardState(false));
      expect(latestBottom()).toBe(restingBottom);
      expectTouchEnabled(latest);
    });
  },
);

test('diff questions append to the draft and open the composer without pasting into the terminal', () => {
  const consumed = jest.fn();
  const request = { id: 101, terminalId: target.session.terminalId, text: 'Please explain this diff:\n-old\n+new' };
  props.composerStore.setText(target.key, 'Existing question');
  const overrides = { composerDraftRequest: request, onComposerDraftConsumed: consumed };
  mount(overrides);
  expect(ui('MessageComposer').props.initialValue).toBe(`Existing question\n\n${request.text}`);
  const draft = props.composerStore.snapshot(target.key);
  expect(draft.text).toBe(`Existing question\n\n${request.text}`);
  expect(consumed).toHaveBeenCalledWith(request.id);
  expect(props.onHistoryEntry).not.toHaveBeenCalled();
  act(() => renderer.update(<TerminalScreen {...props} {...overrides} composerDraftRequest={{ ...request }} />));
  expect(consumed).toHaveBeenCalledTimes(1);
  expect(props.composerStore.snapshot(target.key)).toBe(draft);
});

test('diff draft requests wait for the originating terminal', () => {
  const consumed = jest.fn();
  mount({ composerDraftRequest: { id: 102, terminalId: 'another-terminal', text: 'private diff' }, onComposerDraftConsumed: consumed });
  expect(renderer.root.findAllByType(MockMessageComposer)).toHaveLength(0);
  expect(props.composerStore.snapshot(target.key).text).toBe('');
  expect(consumed).not.toHaveBeenCalled();
});

test('terminal selections append to an existing draft and open the composer for editing', () => {
  props.composerStore.setText(target.key, 'Existing draft');
  mount();
  const add = ui('TerminalRendererHost').props.onAddToComposer;
  act(() => { add(target, 'selected\ntext'); });
  expect(ui('MessageComposer').props.initialValue).toBe('Existing draft\n\nselected\ntext');
  expect(props.composerStore.snapshot(target.key).text).toBe('Existing draft\n\nselected\ntext');
  expect(ui('MessageComposer').props.autoFocus).toBe(true);
  act(() => { add(target, 'another selection'); });
  expect(mockComposerHandle.setNativeProps).toHaveBeenLastCalledWith({ text: 'Existing draft\n\nselected\ntext\n\nanother selection' });
  // The bubble is already open: whether it has the keyboard is the user's choice.
  expect(mockComposerHandle.focus).not.toHaveBeenCalled();
  expect(props.onHistoryEntry).not.toHaveBeenCalled();
  act(() => { add({ ...target, key: 'another-pane' }, 'wrong pane'); });
  expect(props.composerStore.snapshot('another-pane').text).toBe('');
});


test('a cached Keys terminal keeps focus while its first Core attachment pauses input', async () => {
  mount({}, 'keys');
  emitKeyboard(true);
  const route = { logicalId: 'B/t1/created', ticket: 'B', attached: false, eligible: true, selected: true, forwarded: false };
  const opening = { ...target, route, session: { ...target.session, status: 'connecting' as const } };
  act(() => renderer.update(<TerminalScreen {...props} activeTarget={opening} targets={[opening]} />));
  expect(terminalHandle.setKeyboardEnabled).toHaveBeenLastCalledWith(true);
  await press('escapeKey');
  expect(terminalHandle.input).not.toHaveBeenCalled();
  const attached = { ...target, route: { ...route, attached: true } };
  act(() => renderer.update(<TerminalScreen {...props} activeTarget={attached} targets={[attached]} />));
  await press('escapeKey');
  expect(terminalHandle.input).toHaveBeenCalledTimes(1);
  expect(terminalHandle.setKeyboardEnabled).not.toHaveBeenCalledWith(false);
});

test('reconnection preserves the visible keyboard without dismissing or refitting', async () => {
  mount();
  await enter('keys');
  emitKeyboard(true);
  jest.mocked(Keyboard.dismiss).mockClear();
  for (const status of ['connecting', 'disconnected', 'connected'] as const) {
    const nextTarget = { ...target, client: target.client, session: { ...target.session, status } };
    act(() => renderer.update(<TerminalScreen {...props} activeTarget={nextTarget} targets={[nextTarget]} />));
    expect(terminalHandle.setKeyboardEnabled).toHaveBeenLastCalledWith(true);
    expect(modeButton('keys').props.accessibilityState.selected).toBe(true);
  }
  expect(Keyboard.dismiss).not.toHaveBeenCalled();
  expect(terminalHandle.fit).not.toHaveBeenCalled();
});

test.each([false, true])('GitHub discovery status stays actionable and stays put while the keyboard moves (loading=%s)', loading => {
  const onRequestGithub = jest.fn();
  const label = 'GitHub discovery status';
  mount({ onRequestGithub, githubStatusLabel: label, githubDiscovering: loading }, 'keys');
  const statusButton = () => renderer.root.findAll(node => String(node.type) === 'Button' && node.props.accessibilityLabel === label);
  expect(statusButton()).toHaveLength(1);
  act(() => { statusButton()[0].props.onPress(); });
  expect(onRequestGithub).toHaveBeenCalledTimes(1);
  emitKeyboard(true);
  expect(statusButton()).toHaveLength(1);
  emitKeyboard(false);
  expect(statusButton()).toHaveLength(1);
});

describe('input modes', () => {
  const other = { ...target, key: 'target-2', session: { ...target.session, terminalId: 'terminal-2' } };
  const targets = [target, other];
  const render = (overrides: Partial<Props> = {}) => {
    act(() => renderer.update(<TerminalScreen {...props} targets={targets} {...overrides} />));
  };
  const intercept = () => ui('TerminalRendererHost').props.onInputBack as (() => void) | undefined;
  const clearCommands = () => {
    for (const command of [terminalHandle.focus, terminalHandle.blur, terminalHandle.setKeyboardEnabled,
      mockComposerHandle.focus, mockComposerHandle.blur, jest.mocked(Keyboard.dismiss)]) command.mockClear();
  };
  const expectNoCommands = () => {
    for (const command of [terminalHandle.focus, terminalHandle.blur, terminalHandle.setKeyboardEnabled,
      mockComposerHandle.focus, mockComposerHandle.blur, Keyboard.dismiss]) expect(command).not.toHaveBeenCalled();
  };

  test('switching agents replaces the shortcut and sends the matching terminal sequence', async () => {
    mount({ composerAgent: 'codex' }, 'keys');
    const shortcut = (label: string) => renderer.root.findAll(node => String(node.type) === 'Button'
      && node.findAll(child => child.props.label === label).length > 0);
    expect(shortcut('ALT+M')).toHaveLength(0);
    await act(async () => shortcut('⇧←')[0].props.onPress());
    expect(terminalHandle.input).toHaveBeenLastCalledWith('\u001b[1;2D');
    act(() => renderer.update(<TerminalScreen {...props} composerAgent="agy" />));
    expect(shortcut('⇧←')).toHaveLength(0);
    await act(async () => shortcut('ALT+M')[0].props.onPress());
    expect(terminalHandle.input).toHaveBeenLastCalledWith('\u001bm');
  });

  test('each mode shows exactly its own controls', async () => {
    const onOpenShells = jest.fn();
    mount({ onOpenShells });
    expect(shownMode()).toBe('hidden');
    const bar = () => byTestID(`terminal-input-${shownMode()}`)[0];
    const buttons = () => bar().findAll(node => String(node.type) === 'Button');
    expect(buttons().slice(0, 3).map(node => node.props.testID)).toEqual(['terminal-mode-hidden', 'terminal-mode-keys', 'terminal-mode-compose']);
    expect(buttons().slice(3).map(node => node.props.accessibilityLabel)).toEqual([
      'terminal.escapeKey', 'terminal.upKey', 'terminal.downKey', 'terminal.enterKey', undefined, undefined,
      'terminal.paste', 'terminal.history', 'terminal.attach', 'terminal.openFiles', 'terminal.scanLinks', 'terminal.find',
    ]);
    await press('downKey');
    expect(terminalHandle.input).toHaveBeenLastCalledWith('\u001b[B');
    expect(shownMode()).toBe('hidden');
    act(() => { buttons()[0].props.onLongPress(); });
    expect(onOpenShells).toHaveBeenCalledTimes(1);
    expect(byTestID('terminal-key-row')).toHaveLength(0);
    expect(byTestID('terminal-surface')).toHaveLength(1);

    await enter('keys');
    expect(shownMode()).toBe('keys');
    expect(byTestID('terminal-key-row')).toHaveLength(1);
    expect(renderer.root.findAllByType(MockMessageComposer)).toHaveLength(0);

    await enter('compose');
    expect(shownMode()).toBe('compose');
    expect(byTestID('terminal-key-row')).toHaveLength(0);
    expect(ui('MessageComposer').props).toMatchObject({
      testID: 'terminal-compose-input',
      actions: { sendTestID: 'terminal-compose-send', expandTestID: 'terminal-compose-expand' },
    });

    act(() => { ui('MessageComposer').props.actions.onExpand(); });
    for (const testID of ['terminal-compose-input', 'terminal-compose-send', 'terminal-compose-expand']) {
      expect(byTestID(testID)).toHaveLength(1);
    }
  });

  test('linked glyphs share the scrolling key row and select any mode directly', async () => {
    mount();
    const glyphs = ['KeyboardOff', 'Keyboard', 'MessageCircle'];
    for (const selected of ['compose', 'keys', 'hidden'] as const) {
      await enter(selected);
      const rail = byTestID(`terminal-input-${selected}`)[0].find(node => String(node.type) === 'ScrollView' && node.props.horizontal);
      for (const [mode, glyph, label] of [
        ['hidden', 'KeyboardOff', 'terminal.modeHidden'],
        ['keys', 'Keyboard', 'terminal.modeKeys'],
        ['compose', 'MessageCircle', 'terminal.modeCompose'],
      ] as const) {
        const control = modeButton(mode);
        expect(rail.findAll(node => node === control)).toHaveLength(1);
        expect(control.props.accessibilityLabel).toBe(label);
        expect(control.props.accessibilityState.selected).toBe(mode === selected);
        const contents = control.findAll(node => glyphs.includes(String(node.type)) || String(node.type) === 'Text');
        expect(contents.map(node => node.type)).toEqual([glyph]);
      }
    }
  });

  test('Spaces sits immediately before the three keyboard modes in the scrolling strip', async () => {
    const sidebarControl = <Button testID="spaces-toggle" />;
    mount({ sidebarControl });
    for (const mode of ['hidden', 'keys', 'compose'] as const) {
      await enter(mode);
      const rail = byTestID(`terminal-input-${mode}`)[0].find(node => String(node.type) === 'ScrollView' && node.props.horizontal);
      expect(rail.props.keyboardShouldPersistTaps).toBe('always');
      const controls = rail.findAll(node => String(node.type) === 'Button');
      expect(controls.slice(0, 4).map(node => node.props.testID)).toEqual([
        'spaces-toggle', 'terminal-mode-hidden', 'terminal-mode-keys', 'terminal-mode-compose',
      ]);
      expectTouchEnabled(controls[0]);
    }
  });

  test('only the inactive Compose button marks an unsent draft', async () => {
    mount({}, 'keys');
    const marker = () => byTestID('terminal-draft-marker');
    const originalSize = modeButton('compose').props.className;
    expect(marker()).toHaveLength(0);
    await enter('compose');
    act(() => { ui('MessageComposer').props.onChangeText('unsent'); });
    expect(marker()).toHaveLength(0);
    await enter('hidden');
    expect(marker()).toHaveLength(1);
    expect(modeButton('compose').props.className).toBe(originalSize);
    expect(modeButton('compose').props.accessibilityValue.text).toContain('terminal.unsentDraft');
    await enter('keys');
    expect(marker()).toHaveLength(1);
    await enter('compose');
    act(() => { ui('MessageComposer').props.onChangeText(''); });
    await enter('keys');
    expect(marker()).toHaveLength(0);
  });

  test('selecting compose after hiding keeps the draft', async () => {
    mount();
    await enter('compose');
    act(() => { ui('MessageComposer').props.onChangeText('unsent'); });
    await enter('hidden');
    expect(shownMode()).toBe('hidden');
    expect(mockNativeComposerBlur).toHaveBeenCalledWith(mockComposerHandle);
    await enter('compose');
    expect(shownMode()).toBe('compose');
    expect(ui('MessageComposer').props.initialValue).toBe('unsent');
  });

  test.each(['hidden', 'keys', 'compose'] as const)('observed keyboard changes neither change nor command %s', mode => {
    mount({}, mode);
    clearCommands();
    for (const visible of [true, false, true, false]) {
      emitKeyboard(visible);
      act(() => jest.advanceTimersByTime(2000));
      expect(shownMode()).toBe(mode);
    }
    expectNoCommands();
  });

  test('keys enables native input before asking for the keyboard once', async () => {
    mount();
    clearCommands();
    await enter('keys');
    expect(terminalHandle.setKeyboardEnabled).toHaveBeenCalledTimes(1);
    expect(terminalHandle.setKeyboardEnabled).toHaveBeenCalledWith(true);
    expect(terminalHandle.focus).toHaveBeenCalledTimes(1);
    expect(terminalHandle.setKeyboardEnabled.mock.invocationCallOrder[0])
      .toBeLessThan(terminalHandle.focus.mock.invocationCallOrder[0]);
    act(() => jest.advanceTimersByTime(2000));
    expect(terminalHandle.focus).toHaveBeenCalledTimes(1);
    await enter('hidden');
    expect(terminalHandle.setKeyboardEnabled).toHaveBeenLastCalledWith(false);
  });

  test('rapid repeated presses stay on the chosen mode', async () => {
    mount();
    await enter('compose', tap(1000));
    await enter('compose', tap(1070));
    await enter('keys', tap(1140));
    await enter('keys', tap(1210));
  });

  test('a screen reader press selects its destination without touch coordinates', async () => {
    mount();
    await enter('compose', { nativeEvent: {} } as ReturnType<typeof tap>);
  });

  test('typing in keys never refocuses', async () => {
    const writeToTerminal = jest.fn(async () => {});
    const connected = { ...target, client: { ...target.client, terminal: { writeToTerminal } } } as unknown as typeof target;
    mount({ activeTarget: connected, targets: [connected] }, 'keys');
    emitKeyboard(true);
    clearCommands();
    await act(async () => { await ui('TerminalRendererHost').props.onInput(connected, 'a'); });
    expect(writeToTerminal).toHaveBeenCalledTimes(1);
    expectNoCommands();
  });

  test('entering compose focuses the bubble once and leaves the keyboard alone afterwards', async () => {
    mount({}, 'keys');
    clearCommands();
    await enter('compose');
    expect(ui('MessageComposer').props.autoFocus).toBe(true);
    expect(terminalHandle.handOverKeyboard).toHaveBeenCalledTimes(1);
    expect(terminalHandle.setKeyboardEnabled).not.toHaveBeenCalled();
    expect(terminalHandle.focus).not.toHaveBeenCalled();
    clearCommands();
    emitKeyboard(true);
    emitKeyboard(false);
    act(() => { ui('TerminalRendererHost').props.onScrollActivity(target, true); });
    changeAppState('background');
    changeAppState('active');
    focusWindow();
    act(() => jest.advanceTimersByTime(2000));
    expect(shownMode()).toBe('compose');
    expectNoCommands();
  });

  test.each(['hidden', 'keys', 'compose'] as const)('returning to %s from every kind of absence', mode => {
    props.composerStore.setText(target.key, 'draft');
    mount({ targets }, mode);
    const expectReturn = () => {
      act(() => jest.advanceTimersByTime(2000));
      expect(shownMode()).toBe(mode);
      expect(terminalHandle.focus).toHaveBeenCalledTimes(mode === 'keys' ? 1 : 0);
      expect(mockComposerHandle.focus).not.toHaveBeenCalled();
      if (mode === 'compose') {
        expect(ui('MessageComposer').props).toMatchObject({ initialValue: 'draft', autoFocus: false });
      }
      clearCommands();
    };
    expectReturn(); // Cold start.
    changeAppState('background');
    changeAppState('active');
    focusWindow();
    expectReturn();
    render({ visible: false }); // Herd.
    expect(terminalHandle.setKeyboardEnabled.mock.calls).toEqual(mode === 'keys' ? [[false]] : []);
    render();
    expectReturn();
    render({ activeTarget: other });
    clearCommands();
    render();
    expectReturn();
  });

  test.each([
    ['a restored draft to none', target, other],
    ['none to a restored draft', other, target],
  ])('switching tabs in compose never raises the keyboard, from %s', async (_name, from, to) => {
    // Only a draft read from disk moves a terminal's restoration count.
    props.composerStore.restore(target.key, { text: 'saved draft', composeExpanded: false });
    mount({ targets, activeTarget: from });
    await enter('compose');
    act(() => { ui('MessageComposer').props.onFocus(); });
    emitKeyboard(true);
    emitKeyboard(false); // Back: the bubble keeps focus without its keyboard.
    clearCommands();
    render({ activeTarget: to });
    expect(ui('MessageComposer').props.initialValue).toBe(to === target ? 'saved draft' : '');
    expect(ui('MessageComposer').props.autoFocus).toBe(false);
    expect(mockComposerHandle.focus).not.toHaveBeenCalled();
  });

  test.each(['keys', 'compose'] as const)('without a terminal %s presents nothing, holds no Back and is still there afterwards', mode => {
    mount({ activeTarget: null, targets: [] }, mode);
    expect(shownMode()).toBe('hidden');
    expect(byTestID('terminal-input-hidden')[0].findAll(node => String(node.type) === 'Button')).toHaveLength(0);
    expect(byTestID('terminal-key-row')).toHaveLength(0);
    expect(renderer.root.findAllByType(MockMessageComposer)).toHaveLength(0);
    expect(intercept()).toBeUndefined();
    expect(pressBack()).toBe(false);
    expect(terminalHandle.setKeyboardEnabled).not.toHaveBeenCalledWith(true);
    expect(terminalHandle.focus).not.toHaveBeenCalled();
    expect(props.composerStore.inputMode.snapshot().mode).toBe(mode);

    render();
    expect(shownMode()).toBe(mode);
    expect(terminalHandle.focus).toHaveBeenCalledTimes(mode === 'keys' ? 1 : 0);
    if (mode === 'compose') expect(ui('MessageComposer').props.autoFocus).toBe(false);
  });

  test('the mode is shared by every terminal while drafts are not', async () => {
    mount({ targets });
    await enter('compose');
    act(() => { ui('MessageComposer').props.onChangeText('first'); });
    render({ activeTarget: other });
    expect(shownMode()).toBe('compose');
    expect(ui('MessageComposer').props.initialValue).toBe('');
    await enter('hidden');
    render();
    expect(shownMode()).toBe('hidden');
    expect(props.composerStore.snapshot(target.key).text).toBe('first');
  });

  test('window focus belongs to keys only while keys owns input', async () => {
    mount({}, 'keys');
    await press('find');
    clearCommands();
    focusWindow();
    expect(terminalHandle.focus).not.toHaveBeenCalled();
    await press('find');
    expect(terminalHandle.focus).toHaveBeenCalledTimes(1);
    await press('history');
    clearCommands();
    focusWindow();
    expect(terminalHandle.focus).not.toHaveBeenCalled();
    await enter('hidden');
    focusWindow();
    expect(terminalHandle.focus).not.toHaveBeenCalled();
  });

  test('Back in keys reaches hidden in one press from the native input or from React Native', async () => {
    mount({}, 'keys');
    act(() => intercept()?.());
    expect(shownMode()).toBe('hidden');
    expect(terminalHandle.setKeyboardEnabled).toHaveBeenLastCalledWith(false);
    expect(intercept()).toBeUndefined();
    expect(pressBack()).toBe(false);

    await enter('keys');
    expect(pressBack()).toBe(true);
    expect(shownMode()).toBe('hidden');
    expect(pressBack()).toBe(false);
  });

  test.each(['keys', 'compose'] as const)('Back closes Find before it closes %s', async mode => {
    mount();
    await enter(mode);
    await press('find');
    const find = () => renderer.root.findAllByProps({ label: 'Search terminal' });
    expect(find().length).toBeGreaterThan(0);
    expect(pressBack()).toBe(true);
    expect(find()).toHaveLength(0);
    expect(shownMode()).toBe(mode);
    expect(pressBack()).toBe(true);
    expect(shownMode()).toBe('hidden');
    expect(pressBack()).toBe(false);
  });

  test('Back closes history before it closes keys', async () => {
    mount({}, 'keys');
    await press('history');
    expect(pressBack()).toBe(true);
    expect(button('history').props.accessibilityState.expanded).toBe(false);
    expect(shownMode()).toBe('keys');
    expect(pressBack()).toBe(true);
    expect(shownMode()).toBe('hidden');
  });

  test('native Back is held only while keys owns a visible terminal', async () => {
    mount({ targets }, 'keys');
    expect(intercept()).toBeDefined();
    for (const away of [{ visible: false }]) {
      render(away);
      expect(intercept()).toBeUndefined();
      expect(pressBack()).toBe(false);
      render();
      expect(intercept()).toBeDefined();
    }
    for (const overlay of ['find', 'history']) {
      await press(overlay);
      expect(intercept()).toBeUndefined();
      await press(overlay);
      expect(intercept()).toBeDefined();
    }
    await enter('compose');
    expect(intercept()).toBeUndefined();
  });

  test('Back in compose closes the bubble, and an expanded composer collapses first', async () => {
    mount();
    await enter('compose');
    act(() => { ui('MessageComposer').props.onChangeText('kept'); ui('MessageComposer').props.actions.onExpand(); });
    expect(pressBack()).toBe(true);
    expect(ui('MessageComposer').props.fullScreen).toBeUndefined();
    expect(shownMode()).toBe('compose');
    expect(ui('MessageComposer').props.initialValue).toBe('kept');
    expect(pressBack()).toBe(true);
    expect(shownMode()).toBe('hidden');
    expect(props.composerStore.snapshot(target.key).text).toBe('kept');
  });

  test('changing sidebar width keeps the focused composer and draft', async () => {
    mount();
    await enter('compose');
    emitKeyboard(true);
    const field = ui('MessageComposer');
    act(() => { field.props.onChangeText('keep across folds'); });
    clearCommands();
    for (const sidebarWidth of [280, 0, 328]) {
      act(() => renderer.update(<TerminalScreen {...props} sidebarWidth={sidebarWidth} />));
      expect(ui('MessageComposer')).toBe(field);
      expect(props.composerStore.snapshot(target.key).text).toBe('keep across folds');
    }
    expect(mockComposerHandle.blur).not.toHaveBeenCalled();
    expect(Keyboard.dismiss).not.toHaveBeenCalled();
  });

  test.each([false, true])('expanding and collapsing keep one text field and leave its keyboard alone', async useBack => {
    mount();
    await enter('compose');
    emitKeyboard(true);
    act(() => { ui('MessageComposer').props.onChangeText('kept'); });
    const instance = ui('MessageComposer');
    clearCommands();
    act(() => { instance.props.actions.onExpand(); });
    expect(ui('MessageComposer')).toBe(instance);
    expect(instance.props.fullScreen).toBeDefined();
    if (useBack) expect(pressBack()).toBe(true);
    else await press('collapseComposer');
    expect(ui('MessageComposer')).toBe(instance);
    expect(instance.props.fullScreen).toBeUndefined();
    expect(props.composerStore.snapshot(target.key)).toMatchObject({ text: 'kept', composeExpanded: false });
    expect(mockComposerHandle.focus).not.toHaveBeenCalled();
    expect(mockComposerHandle.blur).not.toHaveBeenCalled();
    expect(Keyboard.dismiss).not.toHaveBeenCalled();
  });

  describe('switching with the keyboard up', () => {
    /** Every call that can move the keyboard, in order. */
    const recordCalls = () => {
      const calls: string[] = [];
      const record = (name: string, command: jest.Mock) => command.mockImplementation((...args: unknown[]) => { calls.push([name, ...args].join(' ')); });
      record('native enabled', terminalHandle.setKeyboardEnabled);
      record('native hand over', terminalHandle.handOverKeyboard);
      record('native focus', terminalHandle.focus);
      record('native blur', terminalHandle.blur);
      record('bubble focus', mockComposerHandle.focus);
      record('bubble blur', mockComposerHandle.blur);
      record('dismiss', jest.mocked(Keyboard.dismiss) as jest.Mock);
      return calls;
    };

    // The pinned keyboard goes straight from compose to keys without hiding.
    afterEach(() => { mockXrSize = null; });

    test.each([false, true])('XR compose to keys focuses native input before the bubble goes away (real portal=%s)', async portal => {
      mockXrSize = { width: 640, height: 360 };
      mockRealPortal = portal;
      act(() => {
        renderer = create(<><TerminalScreen {...props} /><PortalHost /></>, {
          createNodeMock: element => element.type === 'TerminalRendererHost' ? terminalHandle : null,
        });
      });
      act(() => { ui('TerminalRendererHost').props.onReady(); });
      await enter('compose');
      emitKeyboard(true);
      const calls = recordCalls();
      await enter('keys');
      expect(calls).toEqual(['native enabled true', 'native focus']);
      expect(shownMode()).toBe('keys');
      // React Native would hide the keyboard if the bubble left while it still had focus.
      const bubble = ui('MessageComposer');
      const hidden = renderer.root.find(node => String(node.type) === 'View' && node.props.pointerEvents === 'none'
        && node.findAllByType(MockMessageComposer).length > 0);
      expect(hidden.props).toMatchObject({
        accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants', collapsable: false,
      });
      act(() => jest.advanceTimersByTime(500));
      expect(ui('MessageComposer')).toBe(bubble);
      mockComposerHandle.isFocused.mockReturnValue(false);
      act(() => { bubble.props.onBlur(); });
      expect(ui('MessageComposer')).toBe(bubble);
      act(() => jest.advanceTimersByTime(500));
      expect(renderer.root.findAllByType(MockMessageComposer)).toHaveLength(0);
      expect(calls).toEqual(['native enabled true', 'native focus']);
    });

    test('keys to compose leaves the keyboard for the bubble that opens focused', async () => {
      mount({}, 'keys');
      emitKeyboard(true);
      const calls = recordCalls();
      await enter('compose');
      expect(calls).toEqual(['native hand over']);
      expect(ui('MessageComposer').props.autoFocus).toBe(true);
    });

    test('hiding before Android reports focus still blurs the native editor', async () => {
      mount({}, 'keys');
      emitKeyboard(true);
      await enter('compose');
      mockComposerHandle.isFocused.mockReturnValue(false);
      mockNativeComposerBlur.mockClear();
      await enter('hidden');
      expect(mockNativeComposerBlur).toHaveBeenCalledWith(mockComposerHandle);
    });

    test('switching back before the hand-over ends keeps the bubble and focuses it again', async () => {
      mockXrSize = { width: 640, height: 360 };
      mount();
      await enter('compose');
      emitKeyboard(true);
      const first = ui('MessageComposer');
      await enter('keys');
      const calls = recordCalls();
      // The blur of the hand-over is late: the user has already left keys.
      const lateBlur = first.props.onBlur;
      await act(async () => {
        modeButton('compose').props.onPress(nextTap());
        lateBlur();
      });
      expect(ui('MessageComposer')).toBe(first);
      expect(calls).toEqual(['native hand over', 'bubble focus']);
      act(() => jest.advanceTimersByTime(1000));
      expect(ui('MessageComposer')).toBe(first);
    });

    test('a bubble that takes focus late, in keys, gives it back', async () => {
      mockXrSize = { width: 640, height: 360 };
      mount();
      await enter('compose');
      await enter('keys');
      const calls = recordCalls();
      act(() => { ui('MessageComposer').props.onFocus(); });
      expect(calls).toEqual(['native focus']);
    });

    test('returning to compose before the keys render keeps the focused editor mounted', async () => {
      mockXrSize = { width: 640, height: 360 };
      mount();
      await enter('compose');
      emitKeyboard(true);
      const first = ui('MessageComposer');
      mockComposerHandle.blur.mockClear();
      await act(async () => {
        modeButton('keys').props.onPress(nextTap(30));
        modeButton('compose').props.onPress(nextTap(30));
      });
      expect(mockComposerHandle.blur).not.toHaveBeenCalled();
      expect(ui('MessageComposer')).toBe(first);
    });

    test('the last selection before redraw wins', async () => {
      mount();
      await act(async () => {
        for (const mode of ['keys', 'hidden', 'compose'] as const) modeButton(mode).props.onPress(nextTap(30));
      });
      expect(shownMode()).toBe('compose');
      expect(ui('MessageComposer').props.autoFocus).toBe(true);
      await enter('hidden');
    });

    test('the glyph never intercepts touches on the button', () => {
      mount();
      for (const mode of ['hidden', 'keys', 'compose'] as const) {
        const { children } = modeButton(mode);
        expect(children).toHaveLength(1);
        expect((children[0] as ReactTestInstance).props.pointerEvents).toBe('none');
      }
    });

    test('Find holding the keyboard needs no hand-over', async () => {
      mockXrSize = { width: 640, height: 360 };
      mount();
      await enter('compose');
      await press('find');
      await enter('keys');
      expect(renderer.root.findAllByType(MockMessageComposer)).toHaveLength(0);
    });
  });


  test('a pinned XR shell shows keys, refuses to hide, and leaves the phone mode as it was', async () => {
    mockXrSize = { width: 640, height: 360 };
    try {
      mount();
      expect(shownMode()).toBe('keys');
      expect(modeButton('keys').props.accessibilityState.selected).toBe(true);
      expect(modeButton('hidden').props.accessibilityState.disabled).toBe(true);
      expect(pressBack()).toBe(false);
      mockXrSize = null;
      render();
      expect(shownMode()).toBe('hidden');
    } finally {
      mockXrSize = null;
    }
  });
});
