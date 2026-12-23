import { usePresentationSize } from '../hooks/usePresentationSize';
import { ChatSearchBar } from './ChatSearchBar';
import { FLOATING_WARNING_BANNER_HEIGHT, FloatingWarningBanner, FloatingWarningOffsetContext } from './FloatingWarningBanner';
import { GitHubMark } from './GitHubMark';
import { EMPTY_TERMINAL_SEARCH } from '../lib/terminalSearch';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import type { TerminalInputPermitLike } from 'react-native-saddle-ssh';
import ArrowBigUp from 'lucide-react-native/icons/arrow-big-up';
import ArrowDown from 'lucide-react-native/icons/arrow-down';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import ArrowRight from 'lucide-react-native/icons/arrow-right';
import ArrowRightToLine from 'lucide-react-native/icons/arrow-right-to-line';
import ArrowUp from 'lucide-react-native/icons/arrow-up';
import BookOpen from 'lucide-react-native/icons/book-open';
import ChevronUp from 'lucide-react-native/icons/chevron-up';
import CircleArrowOutUpLeft from 'lucide-react-native/icons/circle-arrow-out-up-left';
import ClipboardPaste from 'lucide-react-native/icons/clipboard-paste';
import CornerDownLeft from 'lucide-react-native/icons/corner-down-left';
import Delete from 'lucide-react-native/icons/delete';
import FolderOpen from 'lucide-react-native/icons/folder-open';
import Globe2 from 'lucide-react-native/icons/earth';
import History from 'lucide-react-native/icons/rotate-ccw-clock';
import KeyboardIcon from 'lucide-react-native/icons/keyboard';
import KeyboardOff from 'lucide-react-native/icons/keyboard-off';
import MessageCircle from 'lucide-react-native/icons/message-circle';
import Minimize2 from 'lucide-react-native/icons/minimize-2';
import Option from 'lucide-react-native/icons/option';
import Paperclip from 'lucide-react-native/icons/paperclip';
import Search from 'lucide-react-native/icons/search';
import SquareTerminal from 'lucide-react-native/icons/square-terminal';
import TriangleAlert from 'lucide-react-native/icons/triangle-alert';
import Undo2 from 'lucide-react-native/icons/undo-2';
import X from 'lucide-react-native/icons/x';
import type { LucideIcon } from 'lucide-react-native';
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  codegenNativeCommands,
  Image,
  Keyboard,
  Modal,
  NativeModules,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type TextInputInstance,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { useKeyboardInset } from '@/src/hooks/useKeyboardInset';
import { useHorizontalScrollBounds } from '../hooks/useHorizontalScrollBounds';
import { useClipboardCopyFeedback } from '../hooks/useClipboardCopyFeedback';
import { useScrollActivity } from '../hooks/useScrollActivity';
import { useSynchronousState } from '../hooks/useSynchronousState';
import { browserRegistry } from '../browser/registry';
import {
  contentInsetsWithSessionChrome,
  LATEST_BUTTON_CLASS_NAME,
  LATEST_BUTTON_ICON_SIZE,
  TERMINAL_FLOATING_ACTION_GAP,
  terminalInsetsWithTopPull,
  terminalControlBarInset,
  terminalKeyboardOffset,
  terminalLatestButtonBottom,
  terminalViewportLayout,
  type VisualContentInsets,
} from '@/src/lib/floatingChrome';
import { shouldDisplayLatencyWarning } from '@/src/lib/latencyWarning';
import { cn } from '@/src/lib/utils';
import { APP_FROSTED_GLASS_SURFACE_PROPS } from '../lib/appGlass';
import {
  orderTerminalControls,
  swapTerminalArrowControls,
  terminalArrowControlCanSwap,
  terminalControlIsVisible,
  TERMINAL_CONTROL_HIT_SLOP,
  TERMINAL_ICON_CONTROL_CLASS,
  TERMINAL_TEXT_CONTROL_CLASS,
  type TerminalControlId,
  type TerminalControlUsage,
} from '../lib/terminalControls';
import { presentedTerminalInputMode, type TerminalInputEvent } from '../lib/terminalInputMode';
import { OfflineTerminalBackend } from '../lib/offlineTerminalBackend';
import {
  terminalLatestButtonVisible,
  terminalScrollbackMode,
  type TerminalRenderTarget,
} from '../lib/terminalRenderer';
import type { TerminalProtocolState } from '../lib/terminalBridge';
import type { TerminalPreferences } from '../services/devicePreferences';
import {
  beginTerminalInputTrace,
  endTerminalWriteTrace,
  withTerminalWriteTrace,
} from '../services/performanceTrace';
import { reportBackgroundFailure } from '../services/backgroundOperations';
import { uploadPastedComposerImage } from '../services/composerImagePaste';
import {
  discardClipboardAttachment,
  type ClipboardAttachmentResult,
} from '../services/attachmentPaste';
import { hapticPress, hapticSend } from '../services/interactionFeedback';
import Clipboard from '@react-native-clipboard/clipboard';
import Animated, { useAnimatedRef, useAnimatedStyle, useDerivedValue, type SharedValue } from 'react-native-reanimated';
import { recordTerminalKeyboardDiagnostic } from '../services/terminalKeyboardDiagnostics';
import {
  applyTerminalModifiers,
  type TerminalModifierState,
} from '../lib/terminalInput';
import {
  moveTerminalScroll,
  scrollOffsetFromDrag,
  terminalScrollThumb,
} from '../lib/terminalScroll';
import type {
  ComposeAttachment,
  QueuedComposerMessage,
  TerminalComposerSnapshot,
  TerminalComposerStore,
} from '../lib/terminalComposerStore';
import { terminalSerializedTranscript } from '../lib/terminalTranscript';
import {
  resolveTerminalVolumeKeyAction,
  type TerminalVolumeKey,
} from '../lib/volumeKeys';
import { addTerminalVolumeKeyListener } from '../services/volumeKeys';
import { terminalFontFamily } from '../lib/terminalFonts';
import type { TerminalSessionStatus } from '../terminalSessions';
import { colors, latestButtonStyle, useTheme } from '../theme';
import {
  TerminalRendererHost,
  type TerminalRendererHandle,
} from './TerminalRendererHost';
import { type ComposerInput, MessageComposer } from './MessageComposer';
import { ComposerUploadRows } from './ComposerUploadRows';
import { GlassOverlayHost, GlassPortal, GlassSurface, useAppGlassEnabled } from './GlassSurface';
import {
  OverlayScrollbar,
  type OverlayScrollbarDragEvent,
} from './OverlayScrollbar';
import { AnimatedAgentStatusGlyph } from './app-ui';
import { Button, type ButtonProps } from './ui/button';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

import type { TerminalResidencyEnd } from '../lib/terminalResidency';
import type { ComposerDraftRequest } from '../lib/composerDraftRequest';
import { ChatComposerSelection } from './ChatComposerSelection';
import { ChatSlashCommands } from './ChatSlashCommands';
import type { ChatAgent } from '../lib/agentChatSession';

const TERMINAL_INPUT_CONTEXT = 'terminal-input-send';
const DEFAULT_TERMINAL_PROTOCOL: TerminalProtocolState = { kittyKeyboardReportAll: false };

interface Props {
  onResidencyEnd?: TerminalResidencyEnd;
  activeTarget: TerminalRenderTarget | null;
  targets: readonly TerminalRenderTarget[];
  visible: boolean;
  retainCanvas?: boolean;
  deferPrewarm?: boolean;
  preferences: TerminalPreferences;
  controlUsage: TerminalControlUsage;
  historyEntries: readonly string[];
  compact?: boolean;
  sessionControls?: ReactNode;
  sessionChromeInset?: number;
  onControlBarHeightChange?: (height: number) => void;
  latencyMs?: number | null;
  latencyWarningActive?: boolean;
  onControlUse: (control: TerminalControlId) => void;
  onHistoryEntry: (entry: string) => void;
  composerDraftRequest?: ComposerDraftRequest;
  onComposerDraftConsumed?: (id: number) => void;
  composerStore: TerminalComposerStore;
  onComposerQueueChange?: (
    terminalId: string,
    messages: readonly TerminalComposerQueueItem[],
  ) => void;
  linkScanRequest?: number;
  pasteRequest?: {
    id: number;
    text: string;
  };
  onPasteConsumed?: (id: number) => void;
  onRequestAttachment?: (blurTarget?: RefObject<ViewInstance | null>) => void;
  onRequestFiles?: () => void;
  onRequestGithub?: () => void;
  githubStatusLabel?: string;
  githubDiscovering?: boolean;
  onRequestLinks?: () => void;
  chatControl?: {
    accessibilityLabel: string;
    active: boolean;
    disabled: boolean;
    loading: boolean;
    onPress: () => void;
  };
  chatViewEnabled: boolean;
  composerAgent?: ChatAgent | null;
  renderViewportOverlay?: (
    insets: VisualContentInsets,
    latestButtonBottom: number,
    search: { open: boolean; onClose: () => void },
    animatedBottomInset: SharedValue<number>,
  ) => ReactNode;
  viewportOverlayBackground?: ReactNode;
  onOpenLink?: (link: string) => void;
  onLinksScanned?: (links: string[]) => void;
  onInteraction?: (target: TerminalRenderTarget) => void;
  onXrExit?: () => void;
  onXrFontSizeChange?: (size: number) => void;
  onFontSizeChange: (target: TerminalRenderTarget, fontSize: number) => void;
  onClose: () => void;
  onStatus: (
    target: TerminalRenderTarget,
    status: TerminalSessionStatus,
    error?: string,
    reconnectAttempt?: number,
  ) => void;
}

export interface TerminalComposerQueueItem {
  id: string;
  historyEntry: string;
  sending: boolean;
  error: string | null;
}

export interface TerminalScreenHandle {
  enqueueComposerMessage: (
    text: string,
    attachmentPaths: readonly string[],
  ) => boolean;
}

type TerminalKeyDefinition = readonly [
  label: string,
  input: string,
  face: 'text' | 'symbol',
];

function sendsEnter(draft: TerminalComposerSnapshot) {
  return !draft.text.length && !draft.attachments.length && !draft.imagePastes.size;
}

const ENTER_INPUT = '\r';
const TERMINAL_FIT_DEFER_MS = 40;
/** How long an XR shell may be without its keyboard before it is asked for again. */
const XR_KEYBOARD_RESTORE_MS = 120;
/** How long after switching to keys an unseen bubble that has lost focus may stay, ready for a switch back. */
const COMPOSER_HAND_OVER_MS = 500;
/** Two taps are one double-tap when their fingers lift within this time, about this close together (dp). */
const DOUBLE_TAP_MS = 400;
const DOUBLE_TAP_SLOP = 24;
const nativeComposerCommands = () => codegenNativeCommands<{
  focus: (input: TextInputInstance) => void;
  setTextAndSelection: (input: TextInputInstance, eventCount: number, value: string, start: number, end: number) => void;
}>({ supportedCommands: ['focus', 'setTextAndSelection'] });
type ModeButton = Extract<TerminalInputEvent, 'show' | 'switch' | 'hide'>;
const TERMINAL_CONTROL_LONG_PRESS_MS = 450;

const TERMINAL_KEYS: Partial<Record<TerminalControlId, TerminalKeyDefinition>> =
  {
    esc: ['ESC', '\u001b', 'text'],
    tab: ['TAB', '\t', 'text'],
    'ctrl-c-x2': ['^C×2', '\u0003\u0003', 'text'],
    'shift-right': ['⇧→', '\u001b[1;2C', 'text'],
    'alt-m': ['ALT+M', '\u001bm', 'text'],
    up: ['↑', '\u001b[A', 'symbol'],
    left: ['←', '\u001b[D', 'symbol'],
    right: ['→', '\u001b[C', 'symbol'],
    down: ['↓', '\u001b[B', 'symbol'],
    enter: ['ENTER', ENTER_INPUT, 'text'],
    slash: ['/', '/', 'symbol'],
    pipe: ['|', '|', 'symbol'],
    tilde: ['~', '~', 'symbol'],
    end: ['END', '\u001b[F', 'text'],
    'page-up': ['PG↑', '\u001b[5~', 'text'],
    'page-down': ['PG↓', '\u001b[6~', 'text'],
    home: ['HOME', '\u001b[H', 'text'],
  };

interface TerminalIconDefinition {
  accessibilityKey: string;
  icon: LucideIcon;
}

const TERMINAL_KEY_ICONS: Partial<
  Record<TerminalControlId, TerminalIconDefinition>
> = {
  up: { icon: ArrowUp, accessibilityKey: 'terminal.upKey' },
  left: { icon: ArrowLeft, accessibilityKey: 'terminal.leftKey' },
  right: { icon: ArrowRight, accessibilityKey: 'terminal.rightKey' },
  down: { icon: ArrowDown, accessibilityKey: 'terminal.downKey' },
};

const ICONIC_TERMINAL_KEYS: Partial<
  Record<TerminalControlId, TerminalIconDefinition>
> = {
  esc: { icon: CircleArrowOutUpLeft, accessibilityKey: 'terminal.escapeKey' },
  tab: { icon: ArrowRightToLine, accessibilityKey: 'terminal.tabKey' },
  enter: { icon: CornerDownLeft, accessibilityKey: 'terminal.enterKey' },
};

const WEBVIEW_STYLE = { flex: 1, backgroundColor: 'transparent' } as const;
const BACKGROUND_SCREEN_STYLE = { mixBlendMode: 'screen' } as const;
const TERMINAL_ICON_BOX_CLASS = 'size-5 items-center justify-center';
const TERMINAL_ICON_SIZE = 18;
const TERMINAL_CONTROL_LABEL_STYLE = {
  includeFontPadding: false,
  textAlignVertical: 'center',
} as const;

interface TerminalScrollbarDragSnapshot {
  target: TerminalRenderTarget;
  startOffset: number;
  maxOffset: number;
  lastOffset: number;
  thumbHeight: number;
  trackHeight: number;
}

export function TerminalBackground({
  preferences,
}: {
  preferences: TerminalPreferences;
}) {
  if (!preferences.backgroundImageUri) return null;

  return (
    <View
      accessibilityElementsHidden
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, BACKGROUND_SCREEN_STYLE]}
    >
      <Image
        resizeMode="cover"
        source={{ uri: preferences.backgroundImageUri }}
        style={StyleSheet.absoluteFill}
      />
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: `rgba(0,0,0,${
              preferences.backgroundDimming / 100
            })`,
          },
        ]}
      />
    </View>
  );
}

function TerminalLatencyWarning({
  latencyMs,
  top,
  visible,
}: {
  latencyMs: number | null;
  top: number;
  visible: boolean;
}) {
  const { t } = useTranslation();
  if (!visible) return null;

  const value = latencyMs ?? 0;

  return (
    <FloatingWarningBanner
      top={top}
      message={t('terminal.highLatency')}
      announcement={t('terminal.highLatencyA11y', { value })}
      icon={<TriangleAlert color={colors.warning} size={15} strokeWidth={2.25} />}
    >
      <Text className="font-mono text-[11px] font-semibold text-terminal-warning">
        {value} ms
      </Text>
    </FloatingWarningBanner>
  );
}

function useTerminalModifierState() {
  const [value, setValue] = useState<TerminalModifierState>('off');
  const valueRef = useRef<TerminalModifierState>('off');
  const update = useCallback(
    (
      next:
        | TerminalModifierState
        | ((current: TerminalModifierState) => TerminalModifierState),
    ) => {
      const resolved =
        typeof next === 'function' ? next(valueRef.current) : next;
      valueRef.current = resolved;
      setValue(resolved);
    },
    [],
  );
  return [value, valueRef, update] as const;
}

export const TerminalScreen = forwardRef<TerminalScreenHandle, Props>(
  function TerminalScreenComponent(
    {
      activeTarget,
      onResidencyEnd,
      targets,
      visible: screenVisible,
      retainCanvas,
      deferPrewarm,
      preferences,
      controlUsage,
      historyEntries,
      compact = false,
      sessionControls,
      sessionChromeInset = 0,
      onControlBarHeightChange,
      latencyMs = null,
      latencyWarningActive = false,
      onControlUse,
      onHistoryEntry,
      composerStore,
      composerDraftRequest,
      onComposerDraftConsumed,
      onComposerQueueChange,
      linkScanRequest = 0,
      pasteRequest,
      onPasteConsumed,
      onRequestAttachment,
      onRequestFiles,
      onRequestGithub,
      githubStatusLabel,
      githubDiscovering,
      onRequestLinks,
      chatControl,
      chatViewEnabled,
      composerAgent,
      renderViewportOverlay,
      viewportOverlayBackground,
      onOpenLink,
      onLinksScanned,
      onInteraction,
      onXrExit,
      onXrFontSizeChange,
      onFontSizeChange,
      onClose,
      onStatus,
    }: Props,
    ref,
  ) {
    const { colors: appColors } = useTheme();
    const browserVisible = useSyncExternalStore(
      browserRegistry.subscribe,
      () => browserRegistry.visibleId !== null,
    );
    // Suspend presentation and invalidate pending focus callbacks without changing
    // the per-pane draft, queue, or expanded state.
    const visible = screenVisible && !browserVisible;
    const terminalViewVisible = visible && !chatViewEnabled;
    const appGlassEnabled = useAppGlassEnabled();
    useClipboardCopyFeedback(visible);
    const { t } = useTranslation();
    const { bottom: bottomSafeAreaInset, top: topSafeAreaInset } =
      useSafeAreaInsets();
    const session = activeTarget?.session || null;
    const terminalId = session?.terminalId || '';
    const sessionTitle = session?.title || '';
    const status = session?.status || 'connecting';
    const renderer = useRef<TerminalRendererHandle | null>(null);
    const expandedComposerBlurTarget = useRef<ViewInstance | null>(null);
    const activeTargetRef = useRef(activeTarget);
    const keyboardViewportRef = useAnimatedRef();
    const handledPasteRequest = useRef(0);
    const imagePasteMountedRef = useRef(false);
    const [offlineBackend] = useState(() => new OfflineTerminalBackend());
    const enqueueComposerMessageRef = useRef<
      (text: string, attachmentPaths: readonly string[]) => boolean
    >(() => false);
    const targetsRef = useRef(targets);
    const onHistoryEntryRef = useRef(onHistoryEntry);
    onHistoryEntryRef.current = onHistoryEntry;
    const composeInputRef = useRef<TextInputInstance | null>(null);
    const composeInput = useCallback(() => composeInputRef.current, []);
    const lastComposeEdit = useRef<{ input: TextInputInstance | null; eventCount: number } | null>(null);
    const [ready, setReady] = useState(false);
    const { scrolling, beginScroll, endScroll, resetScroll } = useScrollActivity();
    useEffect(() => {
      resetScroll();
    }, [activeTarget?.key, visible, chatViewEnabled, resetScroll]);
    const [error, setError] = useState<string | null>(null);
    const [ctrl, ctrlRef, setCtrl] = useTerminalModifierState();
    const [shift, shiftRef, setShift] = useTerminalModifierState();
    const [alt, altRef, setAlt] = useTerminalModifierState();
    useEffect(() => {
      renderer.current?.setInputModifiers(ctrl !== 'off' || alt !== 'off' || shift !== 'off');
    }, [activeTarget?.key, alt, ctrl, ready, shift]);
    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [searchCase, setSearchCase] = useState(false);
    const [searchRegex, setSearchRegex] = useState(false);
    const [searchResult, setSearchResult] = useState(EMPTY_TERMINAL_SEARCH);
    const searchResultsReady = searchResult.query === searchQuery
      && searchResult.caseSensitive === searchCase && searchResult.regex === searchRegex;
    const [composerHeight, setComposerHeight] = useState(0);
    const [controlBarHeight, setControlBarHeight] = useState(
      terminalControlBarInset(bottomSafeAreaInset),
    );
    const handledComposerDraft = useRef<number | null>(null);
    const composer = useSyncExternalStore(
      composerStore.subscribe,
      () => composerStore.snapshot(activeTarget?.key || ''),
    );
    const terminalInput = useSyncExternalStore(
      composerStore.inputMode.subscribe,
      composerStore.inputMode.snapshot,
    );
    const presentation = usePresentationSize();
    const xr = terminalViewVisible && session ? presentation : null;
    const [preview, setPreview] = useState({ width: 0, height: 0 });
    const keyboardPinned = !!xr && status === 'connected';
    // Chat has no keys mode; its composer is simply open or closed, per pane.
    // Without a terminal there is nothing to type into, whatever the saved mode.
    const inputMode = !activeTarget ? 'hidden' : chatViewEnabled
      ? composer.composeOpen ? 'compose' : 'hidden'
      : presentedTerminalInputMode(terminalInput, keyboardPinned);
    const composeOpen = inputMode === 'compose';
    const composeExpanded = composeOpen && composer.composeExpanded;
    const normalComposerVisible = composeOpen;
    const anyComposerVisible = normalComposerVisible;
    const composerDocked = terminalViewVisible && composeOpen && !composeExpanded;
    const composerGlass = chatViewEnabled && appGlassEnabled;
    const composeOpenRef = useRef(composeOpen);
    // Each visit gets its own identity, including A -> B -> A and hide/show.
    // Whether the bubble takes focus when it mounts: true after the user opens or
    // focuses it, false once they leave, so coming back never raises the keyboard.
    const composeFocusRef = useRef(false);
    const composerContextRef = useRef({ targetKey: activeTarget?.key, visible, restoration: composer.restoration, chatViewEnabled });
    const composerLeft = composerContextRef.current.targetKey !== activeTarget?.key ||
      composerContextRef.current.visible !== visible ||
      composerContextRef.current.chatViewEnabled !== chatViewEnabled;
    // A draft arriving from disk remounts the editor under a user who never left.
    if (composerLeft || composerContextRef.current.restoration !== composer.restoration) {
      if (composerLeft) composeFocusRef.current = false;
      composerContextRef.current = { targetKey: activeTarget?.key, visible, restoration: composer.restoration, chatViewEnabled };
    }
    const composerContext = composerContextRef.current;
    // React Native hides the keyboard when it blurs or unmounts a focused editor.
    // On the way to keys the bubble therefore stays mounted, unseen, until the
    // native input has taken focus from it and the user has stopped switching.
    const [handOverFrom, setHandOverFrom] = useState<typeof composerContext | null>(null);
    const bubbleHandingOver = handOverFrom === composerContext && inputMode === 'keys';
    useEffect(() => {
      if (!bubbleHandingOver) return;
      const timer = setInterval(() => {
        if (!composeInput()?.isFocused()) setHandOverFrom(null);
      }, COMPOSER_HAND_OVER_MS);
      return () => clearInterval(timer);
    }, [bubbleHandingOver, composeInput]);
    // A bubble kept from an unfinished hand-over has already spent its autoFocus.
    const refocusBubbleRef = useRef(false);
    const [composeVisit, setComposeVisit] = useState(0);
    const lastModeTapRef = useRef<{ event: ModeButton; x: number; y: number; time: number } | null>(null);
    const composeSelectionRef = useRef<{
      context: typeof composerContext;
      start: number;
      end: number;
    } | null>(null);
    const composerInputKey = JSON.stringify([activeTarget?.key, composer.restoration, composeVisit]);
    const imagePastePending = composer.imagePastes.size > 0;
    const enterOnly = sendsEnter(composer);
    const SendIcon = enterOnly ? CornerDownLeft : ArrowUp;
    const sendLabel = t(enterOnly ? 'terminal.sendEnter' : 'terminal.sendBufferedInput');
    const [historyOpen, setHistoryOpen] = useState(false);
    const dispatchInput = useCallback((event: TerminalInputEvent) => {
      composerStore.inputMode.dispatch(event, keyboardPinned);
    }, [composerStore, keyboardPinned]);
    const [cursorGeometry, setCursorGeometry] = useState<{
      targetKey: string;
      bottom: number | null;
      viewportHeight: number;
    } | null>(null);
    const { inset: keyboardInset, animatedInset: animatedKeyboardInset, animatedHeight, visible: keyboardVisible, onLayout: onKeyboardViewportLayout } = useKeyboardInset(keyboardViewportRef);
    const [alternateScreen, setAlternateScreen] = useState(false);
    const [reportedTitle, setReportedTitle] = useState('');
    const [protocolState, setProtocolState] = useState(DEFAULT_TERMINAL_PROTOCOL);
    const [scrollPosition, getScrollPosition, setScrollPosition] =
      useSynchronousState(activeTarget?.scroll);
    const [visualBottomByTarget, setVisualBottomByTarget] = useState<
      Partial<Record<string, boolean>>
    >({});
    const terminalScrollbarDragRef =
      useRef<TerminalScrollbarDragSnapshot | null>(null);
    const pendingTerminalScrollRef = useRef<{
      targetKey: string;
      scroll: TerminalRenderTarget['scroll'];
    } | null>(null);
    const [controlOrder, setControlOrder] = useState(() =>
      orderTerminalControls(controlUsage),
    );
    const { canScrollRight, ...controlScroll } = useHorizontalScrollBounds();
    const scrollThumb = alternateScreen
      ? null
      : terminalScrollThumb(scrollPosition);
    const atVisualBottom = activeTarget
      ? visualBottomByTarget[activeTarget.key] ?? false
      : false;
    const title = reportedTitle || sessionTitle;
    const keysActive = terminalViewVisible && inputMode === 'keys';
    // Discrete visibility is only for content spacing; visual chrome uses native frames.
    const sessionChromeVisible = !keyboardVisible;
    const keyboardOffset = terminalKeyboardOffset(keyboardInset, bottomSafeAreaInset);
    composeOpenRef.current = composeOpen;
    // The target contains native runtime objects; only cursor numbers cross
    // into the animation worklet.
    const cursorBottom = cursorGeometry?.targetKey === activeTarget?.key
      ? cursorGeometry?.bottom : undefined;
    const cursorViewportHeight = cursorGeometry?.targetKey === activeTarget?.key
      ? cursorGeometry?.viewportHeight : undefined;
    const restingInputClearance = alternateScreen || Boolean(chatControl);
    const viewportLayout = useMemo(
      () =>
        terminalViewportLayout({
          composerDocked,
          composerExpanded: composeExpanded,
          composerHeight,
          composerVisible: anyComposerVisible,
          controlBarHeight,
          cursorBottom,
          keyboardInset: keyboardOffset,
          restingInputClearance,
          sessionChromeInset,
          topInset: 0,
          viewportHeight: cursorViewportHeight,
        }),
      [
        composerDocked,
        composeExpanded,
        anyComposerVisible,
        composerHeight,
        controlBarHeight,
        cursorBottom,
        cursorViewportHeight,
        keyboardOffset,
        restingInputClearance,
        sessionChromeInset,
      ],
    );
    const terminalTranslateY = viewportLayout.terminalTranslateY;
    const controlBarStyle = useAnimatedStyle(() => ({
      transform: [{ translateY: -terminalKeyboardOffset(animatedKeyboardInset.value, bottomSafeAreaInset) }],
    }));
    const animatedComposerBottom = useDerivedValue(() => {
      const offset = terminalKeyboardOffset(animatedKeyboardInset.value, bottomSafeAreaInset);
      return controlBarHeight + offset + (offset > 0 ? 0 : Math.max(0, sessionChromeInset));
    });
    const composerStyle = useAnimatedStyle(() => composeExpanded ? {
      bottom: 0,
      paddingTop: topSafeAreaInset,
      paddingBottom: Math.max(bottomSafeAreaInset, animatedHeight.value),
    } : {
      bottom: animatedComposerBottom.value,
      paddingTop: chatViewEnabled ? 8 : 0,
      paddingBottom: chatViewEnabled ? 8 : 0,
    });
    // Meet the composer's bottom edge throughout the native keyboard animation.
    const composerControlBackdropStyle = useAnimatedStyle(() => ({ height: animatedComposerBottom.value }));
    const animatedOverlayBottom = useDerivedValue(() => animatedComposerBottom.value
      + (anyComposerVisible && !composeExpanded ? Math.max(0, composerHeight) : 0));
    const terminalLatestButtonStyle = useAnimatedStyle(() => ({
      bottom: animatedOverlayBottom.value + TERMINAL_FLOATING_ACTION_GAP,
    }));
    const previewHeight = preview.height - controlBarHeight - keyboardOffset
      - (anyComposerVisible ? composerHeight : 0);
    const previewScale = xr ? Math.max(0.01, Math.min(preview.width / xr.width, previewHeight / xr.height)) : 1;
    const terminalCanvasStyle = useAnimatedStyle(() => xr ? {
      transform: [{ scale: previewScale }],
    } : ({
      transform: [{ translateY: terminalViewportLayout({
        composerDocked, composerExpanded: composeExpanded, composerHeight, composerVisible: anyComposerVisible,
        controlBarHeight, keyboardInset: terminalKeyboardOffset(animatedKeyboardInset.value, bottomSafeAreaInset), topInset: 0,
        restingInputClearance,
        sessionChromeInset,
        cursorBottom,
        viewportHeight: cursorViewportHeight,
      }).terminalTranslateY }],
    }));
    const terminalScrollingInsets = useMemo(
      () => contentInsetsWithSessionChrome({
        insets: viewportLayout.terminalInsets,
        sessionChromeInset,
        sessionChromeVisible,
      }),
      [sessionChromeInset, sessionChromeVisible, viewportLayout.terminalInsets],
    );
    // The overlay remains edge-to-edge. Chat View uses this clearance for its
    // end spacer, so manually scrolled rows can still pass beneath the chrome.
    const viewportOverlayInsets = useMemo(
      () => contentInsetsWithSessionChrome({
        insets: viewportLayout.overlayInsets,
        sessionChromeInset,
        sessionChromeVisible,
      }),
      [sessionChromeInset, sessionChromeVisible, viewportLayout.overlayInsets],
    );
    const terminalVisualInsets = useMemo(
      () =>
        // Keep the WebView's boundary reveal stable while native frames move
        // the canvas. A late keyboardDidHide injection must not shift it again.
        terminalInsetsWithTopPull(contentInsetsWithSessionChrome({
          insets: viewportLayout.terminalInsets,
          sessionChromeInset,
          sessionChromeVisible: true,
        }), sessionChromeInset / 2),
      [sessionChromeInset, viewportLayout.terminalInsets],
    );
    const terminalVisualViewport = useMemo(
      () => ({
        // Keep the renderer pullable below the top edge at the beginning of
        // scrollback without adding false occlusion to chat or the scrollbar.
        insets: xr ? { top: 0, bottom: 0 } : terminalVisualInsets,
        // Floating controls overlay a genuinely full-screen xterm. Their measured
        // height is only a visual boundary allowance and never fitted geometry.
        geometryBottomInset: 0,
        alternateScreen,
        scroll: scrollPosition,
      }),
      [alternateScreen, scrollPosition, terminalVisualInsets, xr],
    );
    const viewportLatestButtonBottom = terminalLatestButtonBottom({
      sessionChromeInset,
      sessionChromeVisible,
      terminalBottomInset: viewportLayout.overlayInsets.bottom,
    });
    const latencyWarningVisible = Boolean(
      session && status === 'connected'
      && shouldDisplayLatencyWarning(latencyWarningActive, latencyMs) && !searchOpen,
    );
    const viewportOverlay = renderViewportOverlay?.(
      viewportOverlayInsets,
      viewportLatestButtonBottom,
      { open: searchOpen && chatViewEnabled, onClose: () => setSearchOpen(false) },
      animatedOverlayBottom,
    );
    activeTargetRef.current = activeTarget;
    targetsRef.current = targets;

    useLayoutEffect(() => {
      onControlBarHeightChange?.(controlBarHeight);
    }, [onControlBarHeightChange, controlBarHeight]);

    useImperativeHandle(
      ref,
      () => ({
        enqueueComposerMessage: (text, attachmentPaths) =>
          enqueueComposerMessageRef.current(text, attachmentPaths),
      }),
      [],
    );

    useEffect(() => {
      setError(null);
      setSearchOpen(false);
      setSearchResult(EMPTY_TERMINAL_SEARCH);
      setAlternateScreen(false);
      setReportedTitle('');
      setProtocolState(current => current.kittyKeyboardReportAll ? DEFAULT_TERMINAL_PROTOCOL : current);
      setHistoryOpen(false);
      setCtrl('off');
      setShift('off');
      setAlt('off');
    }, [
      activeTarget?.key,
      setAlt,
      setCtrl,
      setShift,
      terminalId,
    ]);

    const cacheTargetKey = activeTarget?.key || '';
    const offlineSnapshot = useSyncExternalStore(
      offlineBackend.subscribe,
      () => offlineBackend.snapshot(cacheTargetKey),
    );

    useEffect(() => {
      offlineBackend.retain(
        new Set(targets.map(target => target.key)),
      );
    }, [offlineBackend, targets]);

    const activeUsesOfflineScroll = Boolean(
      activeTarget &&
        activeTarget.session.kind !== 'ssh' &&
        terminalScrollbackMode(activeTarget.session).offlineScrollback,
    );
    const activeTargetKey = activeTarget?.key || '';
    const activeRemoteScroll = activeTarget?.scroll;
    useEffect(() => {
      const nextScroll =
        activeUsesOfflineScroll && activeTargetKey
          ? offlineBackend.snapshot(activeTargetKey).scroll
          : activeRemoteScroll;
      if (terminalScrollbarDragRef.current?.target.key === activeTargetKey) {
        pendingTerminalScrollRef.current = {
          targetKey: activeTargetKey,
          scroll: nextScroll,
        };
        return;
      }
      pendingTerminalScrollRef.current = null;
      setScrollPosition(nextScroll);
    }, [activeRemoteScroll, activeTargetKey, activeUsesOfflineScroll, offlineBackend, setScrollPosition]);

    useEffect(() => {
      terminalScrollbarDragRef.current = null;
      pendingTerminalScrollRef.current = null;
    }, [activeTargetKey]);

    const requestTerminalScrollOffset = (
      target: TerminalRenderTarget,
      previousOffset: number,
      desiredOffset: number,
    ) => {
      const lineDifference = desiredOffset - previousOffset;
      const active = activeTargetRef.current;
      if (target.key !== active?.key) return;
      renderer.current?.cancelPendingResumeScroll();
      if (lineDifference === 0) return;

      const current = getScrollPosition();
      if (!current) return;
      const nextScroll = { ...current, offset_from_bottom: desiredOffset };
      setScrollPosition(nextScroll);

      const direction = lineDifference > 0 ? 'up' : 'down';
      const lines = Math.abs(lineDifference);
      if (active.session.status === 'connected' && !active.client.terminal.localScrollback) {
        active.client.terminal
          .scrollTerminal(active.session.terminalId, direction, lines)
          .catch(reason => {
            if (active.key === activeTargetRef.current?.key)
              setError(String(reason));
          });
      } else {
        renderer.current?.scroll(direction, lines);
      }
    };

    const beginTerminalScrollbarDrag = ({
      trackHeight,
      thumbHeight,
    }: Omit<OverlayScrollbarDragEvent, 'dy'>) => {
      const target = activeTargetRef.current;
      const current = getScrollPosition();
      if (!target || !current || trackHeight <= thumbHeight) {
        terminalScrollbarDragRef.current = null;
        return;
      }
      beginScroll();
      terminalScrollbarDragRef.current = {
        target,
        startOffset: current.offset_from_bottom,
        maxOffset: current.max_offset_from_bottom,
        lastOffset: current.offset_from_bottom,
        thumbHeight,
        trackHeight,
      };
    };

    const dragTerminalScrollbar = ({ dy }: OverlayScrollbarDragEvent) => {
      const drag = terminalScrollbarDragRef.current;
      if (!drag) return;
      const desiredOffset = scrollOffsetFromDrag({
        startOffset: drag.startOffset,
        dragDistance: dy,
        maxOffset: drag.maxOffset,
        trackHeight: drag.trackHeight,
        thumbHeight: drag.thumbHeight,
        direction: -1,
        step: 1,
      });
      if (desiredOffset === drag.lastOffset) return;
      const previousOffset = drag.lastOffset;
      drag.lastOffset = desiredOffset;
      requestTerminalScrollOffset(drag.target, previousOffset, desiredOffset);
    };

    const adjustTerminalScrollbar = (direction: 'up' | 'down') => {
      const target = activeTargetRef.current;
      const current = getScrollPosition();
      if (!target || !current) return;
      const amount = Math.max(1, Math.round(current.viewport_rows));
      const desiredOffset = Math.max(
        0,
        Math.min(
          current.max_offset_from_bottom,
          current.offset_from_bottom + (direction === 'up' ? amount : -amount),
        ),
      );
      requestTerminalScrollOffset(
        target,
        current.offset_from_bottom,
        desiredOffset,
      );
    };

    const jumpTerminalToLatest = () => {
      renderer.current?.scrollToVisualBottom();
    };

    const finishTerminalScrollbarDrag = () => {
      terminalScrollbarDragRef.current = null;
      endScroll();
      const correction = pendingTerminalScrollRef.current;
      pendingTerminalScrollRef.current = null;
      if (!correction || correction.targetKey !== activeTargetRef.current?.key)
        return;
      setScrollPosition(correction.scroll);
    };

    const writeInput = async (
      data: string,
      target: TerminalRenderTarget | null = activeTargetRef.current,
      permit?: TerminalInputPermitLike,
    ): Promise<boolean> => {
      if (!target) return false;
      if (target.session.status !== 'connected') {
        return target.key === activeTargetRef.current?.key
          ? Boolean(renderer.current?.input(data))
          : false;
      }
      const inputTrace = beginTerminalInputTrace(
        target.key,
        data.includes('\r') || data.includes('\n') ? 'submit' : 'input',
      );
      onInteraction?.(target);
      setScrollPosition(current =>
        current ? { ...current, offset_from_bottom: 0 } : current,
      );
      try {
        await withTerminalWriteTrace(inputTrace, () =>
          inputTrace
            ? target.client.terminal.writeToTerminal(
                target.session.terminalId,
                data,
                inputTrace,
                permit,
              )
            : target.client.terminal.writeToTerminal(target.session.terminalId, data, null, permit),
        );
        if (target.key === activeTargetRef.current?.key) setError(null);
        return true;
      } catch (reason) {
        endTerminalWriteTrace(inputTrace, false);
        if (target.key === activeTargetRef.current?.key)
          setError(String(reason));
        return false;
      }
    };

    const sendInput = async (
      data: string,
      target: TerminalRenderTarget | null = activeTargetRef.current,
      fromRenderer = false,
      permit?: TerminalInputPermitLike,
    ) => {
      if (!target) return false;
      if (
        !fromRenderer &&
        target.key === activeTargetRef.current?.key &&
        renderer.current?.input(data)
      )
        return true;
      if (target.key !== activeTargetRef.current?.key)
        return writeInput(data, target, permit);
      const value = applyTerminalModifiers(
        data,
        ctrlRef.current,
        altRef.current,
        shiftRef.current,
        protocolState.kittyKeyboardReportAll,
      );
      if (ctrlRef.current === 'armed') setCtrl('off');
      if (shiftRef.current === 'armed') setShift('off');
      if (altRef.current === 'armed') setAlt('off');
      return writeInput(value, target, permit);
    };

    const handleVolumeKey = (key: TerminalVolumeKey) => {
      if (!visible || !session) return;
      const configured =
        key === 'up'
          ? preferences.volumeUpAction
          : preferences.volumeDownAction;
      const action = resolveTerminalVolumeKeyAction(configured, key);
      if (!action || action.type === 'terminal-tab') return;
      if (action.type === 'font-size') {
        renderer.current?.changeFontSize(action.delta);
      } else if (action.type === 'scroll') {
        renderer.current?.scroll(action.direction, 1);
      } else {
        reportBackgroundFailure(sendInput(action.data), TERMINAL_INPUT_CONTEXT);
      }
    };
    const volumeKeyHandlerRef = useRef(handleVolumeKey);
    volumeKeyHandlerRef.current = handleVolumeKey;

    useEffect(() => {
      const subscription = addTerminalVolumeKeyListener(key => volumeKeyHandlerRef.current(key));
      return () => subscription.remove();
    }, []);

    useEffect(() => {
      if (!ready || !visible) return;
      const timer = setTimeout(() => {
        renderer.current?.fit();
      }, TERMINAL_FIT_DEFER_MS);
      return () => clearTimeout(timer);
    }, [ready, terminalId, visible]);

    // The reconciler. Native input follows the mode; nothing native changes it.
    useEffect(() => {
      if (!ready) return;
      // A bubble that opens focused takes the keyboard over; hiding it first would make it blink.
      if (!keysActive && composeOpenRef.current && composeFocusRef.current) {
        renderer.current?.handOverKeyboard();
        const input = composeInput();
        // React Native's own focus() trusts a focus state that lags behind and may do nothing.
        if (input && refocusBubbleRef.current) nativeComposerCommands().focus(input);
      } else renderer.current?.setKeyboardEnabled(keysActive);
      refocusBubbleRef.current = false;
    }, [activeTarget?.key, composeInput, keysActive, ready]);

    // Ask for the keyboard once on entering keys and once on each return to the
    // window. In between, a keyboard the system hid stays hidden until a tap.
    const keysOwnInput = keysActive && !searchOpen && !historyOpen;
    useEffect(() => {
      if (!ready || !keysOwnInput) return;
      renderer.current?.focus();
      const subscription = Platform.OS === 'android'
        ? AppState.addEventListener('focus', () => renderer.current?.focus())
        : AppState.addEventListener('change', state => {
          if (state === 'active') renderer.current?.focus();
        });
      return () => subscription.remove();
    }, [activeTarget?.key, keysOwnInput, ready]);

    const activeKey = activeTarget?.key;
    const setComposeExpanded = useCallback((expanded: boolean) => {
      if (activeKey) composerStore.setToggles(activeKey, composerStore.snapshot(activeKey).composeOpen, expanded);
    }, [activeKey, composerStore]);
    // Back closes Find or history, then the input area, before it navigates. Android hides the keyboard
    // itself first in compose; in keys the native input takes Back before that.
    const backClosesInput = visible && composeExpanded
      || terminalViewVisible && inputMode !== 'hidden' && !keyboardPinned;
    useEffect(() => {
      if (!backClosesInput) return;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (historyOpen) setHistoryOpen(false);
        else if (searchOpen) setSearchOpen(false);
        else if (composeExpanded) setComposeExpanded(false);
        else dispatchInput('back');
        return true;
      });
      return () => subscription.remove();
    }, [backClosesInput, composeExpanded, dispatchInput, historyOpen, searchOpen, setComposeExpanded]);

    // Hold the IME only while a shell owns input. Let search and
    // modal editors take focus, and never write the temporary phone override.
    const pinInput = keyboardPinned && ready && !searchOpen && !historyOpen && !composeExpanded;
    useEffect(() => {
      if (!pinInput || keyboardVisible) return;
      const timer = setTimeout(() => {
        if (AppState.currentState !== 'active') return;
        if (composeOpen) composeInput()?.focus();
        else renderer.current?.focus();
      }, XR_KEYBOARD_RESTORE_MS);
      return () => clearTimeout(timer);
    }, [activeTarget?.key, composeInput, composeOpen, keyboardVisible, pinInput]);

    useEffect(() => {
      if (!linkScanRequest || !ready || !visible) return;
      renderer.current?.scanLinks();
    }, [linkScanRequest, ready, visible]);

    // Only programmatic edits touch native text; IME edits stay uncontrolled.
    const replaceComposeText = useCallback((targetKey: string, text: string, cursor = text.length) => {
      composerStore.setText(targetKey, text);
      if (activeTargetRef.current?.key !== targetKey) return;
      composeSelectionRef.current = { context: composerContextRef.current, start: cursor, end: cursor };
      const input = composeInput();
      if (!input) return;
      if (Platform.OS === 'ios') {
        // Fabric's iOS text input accepts programmatic text through its versioned edit command.
        const { setTextAndSelection } = nativeComposerCommands();
        const edit = lastComposeEdit.current;
        setTextAndSelection(input, edit?.input === input ? edit.eventCount : 0, text, cursor, cursor);
      } else {
        input.setNativeProps({ text });
        input.setSelection(cursor, cursor);
      }
    }, [composeInput, composerStore]);

    const addToComposer = useCallback((text: string, targetKey = activeTargetRef.current?.key) => {
      if (!text || !targetKey || targetKey !== activeTargetRef.current?.key || !visible) return;
      const current = composerStore.snapshot(targetKey).text;
      replaceComposeText(targetKey, current ? `${current}\n\n${text}` : text);
      setSearchOpen(false);
      if (composeOpenRef.current) return;
      composeFocusRef.current = true;
      if (chatViewEnabled) composerStore.setToggles(targetKey, true, composerStore.snapshot(targetKey).composeExpanded);
      else dispatchInput('compose');
    }, [chatViewEnabled, composerStore, dispatchInput, replaceComposeText, visible]);

    // Bind native selection callbacks to the pane that rendered their text.
    const chatSelectionTargetKey = activeTarget?.key;
    const addChatSelectionToComposer = useCallback((text: string) => {
      if (chatViewEnabled && chatSelectionTargetKey) addToComposer(text, chatSelectionTargetKey);
    }, [chatSelectionTargetKey, addToComposer, chatViewEnabled]);

    useEffect(() => {
      if (
        !pasteRequest ||
        !ready ||
        !visible ||
        pasteRequest.id === handledPasteRequest.current
      )
        return;
      handledPasteRequest.current = pasteRequest.id;
      renderer.current?.paste(pasteRequest.text);
      onHistoryEntry(pasteRequest.text);
      onPasteConsumed?.(pasteRequest.id);
    }, [
      onHistoryEntry,
      onPasteConsumed,
      pasteRequest,
      ready,
      terminalId,
      visible,
    ]);

    useEffect(() => {
      if (
        !composerDraftRequest || !ready || !visible ||
        composerDraftRequest.terminalId !== terminalId ||
        handledComposerDraft.current === composerDraftRequest.id
      ) return;
      handledComposerDraft.current = composerDraftRequest.id;
      const target = activeTargetRef.current;
      if (!target) return;
      addToComposer(composerDraftRequest.text, target.key);
      onComposerDraftConsumed?.(composerDraftRequest.id);
    }, [addToComposer, composerDraftRequest, onComposerDraftConsumed, ready, terminalId, visible]);

    const publishQueuedMessages = useCallback(
      (targetKey: string) => {
        const messages = composerStore.snapshot(targetKey).queue;
        const target = targetsRef.current.find(item => item.key === targetKey);
        if (target) {
          onComposerQueueChange?.(
            target.session.terminalId,
            messages.map(
              ({ id, historyEntry, sending, error: queueError }) => ({
                id,
                historyEntry,
                sending,
                error: queueError,
              }),
            ),
          );
        }
      },
      [composerStore, onComposerQueueChange],
    );

    useEffect(() => composerStore.subscribe(publishQueuedMessages), [composerStore, publishQueuedMessages]);

    useEffect(() => composerStore.attachSubmissions(async (permit, key, parts, firstAttempt) => {
      const target = targetsRef.current.find(item => item.key === key);
      const terminalRenderer = renderer.current;
      if (!target || !terminalRenderer) throw new Error('Terminal renderer is unavailable');
      await terminalRenderer.submitPastes(target, parts, firstAttempt, permit);
    }, entry => onHistoryEntryRef.current(entry)), [composerStore]);

    useEffect(() => { composerStore.updateSubmissionTargets(targets); }, [composerStore, targets]);

    useEffect(() => {
      imagePasteMountedRef.current = true;
      return () => {
        imagePasteMountedRef.current = false;
        composerStore.releaseResources();
      };
    }, [composerStore]);

    useEffect(() => {
      const targetKeys = new Set(targets.map(target => target.key));
      composerStore.retain(targetKeys);
    }, [composerStore, targets]);

    useEffect(() => {
      if (!visible) {
        setHistoryOpen(false);
      }
    }, [visible]);

    useEffect(() => {
      if (!visible) return;
      recordTerminalKeyboardDiagnostic('viewport', {
        terminalId, mode: inputMode, keyboardVisible, keyboardInset,
        composerVisible: composeOpen, translateY: terminalTranslateY,
      });
    }, [composeOpen, inputMode, keyboardInset, keyboardVisible, terminalId, terminalTranslateY, visible]);

    useEffect(() => {
      setSearchOpen(false);
    }, [chatViewEnabled, visible]);

    useEffect(() => {
      if (!ready) return;
      if (!searchOpen || chatViewEnabled) {
        renderer.current?.clearSearch();
        return;
      }
      renderer.current?.search(searchQuery, searchCase, searchRegex, 0);
    }, [ready, searchCase, searchOpen, searchQuery, searchRegex, chatViewEnabled]);

    const pasteInput = (text: string, forComposer = composeOpenRef.current) => {
      const targetKey = composerContext.targetKey;
      if (!text || !targetKey || !visible || !imagePasteMountedRef.current ||
          composerContextRef.current !== composerContext) return;
      if (forComposer) {
        const draft = composerStore.snapshot(targetKey);
        const selection = composeSelectionRef.current;
        const start = Math.min(selection?.context === composerContext ? selection.start : draft.text.length, draft.text.length);
        const end = Math.min(selection?.context === composerContext ? selection.end : draft.text.length, draft.text.length);
        replaceComposeText(targetKey, draft.text.slice(0, start) + text + draft.text.slice(end), start + text.length);
      } else {
        renderer.current?.paste(text);
        onHistoryEntry(text);
      }
    };

    const pasteClipboard = async () => {
      const forComposer = composeOpenRef.current;
      const value = await Clipboard.getString();
      pasteInput(value, forComposer || composeOpenRef.current);
    };

    const moveSearch = (direction: -1 | 1) => {
      renderer.current?.search(searchQuery, searchCase, searchRegex, direction);
    };

    const closeSearch = () => setSearchOpen(false);

    const retryNow = () => {
      renderer.current?.retry();
    };

    const isComposerCurrent = () => imagePasteMountedRef.current &&
      composerContextRef.current === composerContext;

    const closeChatComposer = () => {
      composeInput()?.blur();
      if (composerContext.targetKey) composerStore.setToggles(composerContext.targetKey, false);
    };

    const changeInputMode = (event: ModeButton) => {
      const targetKey = composerContext.targetKey;
      if (!targetKey || !isComposerCurrent()) return;
      setHistoryOpen(false);
      if (event === 'switch' && composeOpen && ready && !searchOpen) {
        setHandOverFrom(composerContext);
      } else if (composeOpen) {
        // Unmounting a focused editor does not reliably take its keyboard along.
        composeInput()?.blur();
      } else {
        composeFocusRef.current = true;
        setHandOverFrom(null);
        refocusBubbleRef.current = bubbleHandingOver;
        if (!bubbleHandingOver) setComposeVisit(visit => visit + 1);
      }
      if (chatViewEnabled) {
        setSearchOpen(false);
        composerStore.setToggles(targetKey, !composeOpen);
        return;
      }
      composerStore.setToggles(targetKey, composer.composeOpen);
      dispatchInput(event);
    };

    // A mode button can be replaced by another at the same place between the taps of
    // a double-tap, and the second tap was not meant for that one. The times are those
    // of the touches themselves, so how late the app handles them does not matter.
    const isReplacementTap = (event: ModeButton, { nativeEvent }: GestureResponderEvent) => {
      const { pageX: x, pageY: y, timestamp: time } = nativeEvent;
      const last = lastModeTapRef.current;
      if (last && last.event !== event && time - last.time < DOUBLE_TAP_MS
        && Math.hypot(x - last.x, y - last.y) < DOUBLE_TAP_SLOP) {
        last.time = time; // a third tap still belongs to the first
        return true;
      }
      return false;
    };

    const pressModeButton = (event: ModeButton, press: GestureResponderEvent) => {
      if (isReplacementTap(event, press)) return;
      const { pageX: x, pageY: y, timestamp: time } = press.nativeEvent;
      lastModeTapRef.current = { event, x, y, time };
      changeInputMode(event);
    };

    const enqueueComposeMessage = (
      text: string,
      attachments: readonly ComposeAttachment[],
      targetKey = activeTargetRef.current?.key,
    ): boolean => {
      const target = targetsRef.current.find(item => item.key === targetKey);
      if (!target) return false;
      if (target.key === activeTargetRef.current?.key) onInteraction?.(target);
      if (!composerStore.enqueue(target.key, text, attachments)) return false;
      publishQueuedMessages(target.key);
      composerStore.startSubmissions();
      return true;
    };

    enqueueComposerMessageRef.current = (text, attachmentPaths) =>
      enqueueComposeMessage(
        text,
        attachmentPaths.map(remotePath => ({
          id: composerStore.nextAttachmentId(),
          remotePath,
          previewUri: null,
          dispose: () => {},
        })),
      );

    const submitCompose = (): boolean => {
      const target = activeTargetRef.current;
      if (!target) return false;
      const draft = composerStore.snapshot(target.key);
      if (draft.imagePastes.size) return false;
      onInteraction?.(target);
      if (sendsEnter(draft)) {
        // A stale Send tap after a submission must never accept a remote prompt.
        if (enterOnly) reportBackgroundFailure(sendInput(ENTER_INPUT), TERMINAL_INPUT_CONTEXT);
        return false;
      }
      if (!composerStore.submitDraft(target.key)) return false;
      // Clear the text prop retained by Fabric after paste as well as
      // the native value; clear() alone lets a later layout restore that prop.
      replaceComposeText(target.key, '');
      composeInput()?.clear();
      publishQueuedMessages(target.key);
      composerStore.startSubmissions();
      return true;
    };

    const unqueueComposeMessage = (id: string) => {
      const target = activeTargetRef.current;
      if (!target) return;
      const restored = composerStore.unqueue(target.key, id);
      if (!restored) return;
      publishQueuedMessages(target.key);
      replaceComposeText(target.key, composerStore.snapshot(target.key).text);
    };

    const selectHistoryEntry = (entry: string) => {
      pasteInput(entry);
      setHistoryOpen(false);
    };

    const removeComposeAttachment = (id: number) => {
      const target = activeTargetRef.current;
      if (target) composerStore.removeAttachment(target.key, id);
    };

    const updateComposeText = (value: string) => {
      const target = activeTargetRef.current;
      if (!target) return;
      onInteraction?.(target);
      composerStore.setText(target.key, value);
    };

    const pasteComposerImage = useCallback((picked: ClipboardAttachmentResult) => {
      const target = activeTargetRef.current;
      if (!target || !imagePasteMountedRef.current) {
        discardClipboardAttachment(picked);
        return;
      }
      let upload: ReturnType<typeof uploadPastedComposerImage>;
      try {
        upload = uploadPastedComposerImage(target.client.native, picked,
          progress => composerStore.updateUploadProgress(target.key, id, progress));
      } catch (pasteError) {
        discardClipboardAttachment(picked);
        setError(pasteError instanceof Error ? pasteError.message : String(pasteError));
        return;
      }
      const id = composerStore.beginImagePaste(target.key, upload.cancel, picked.name);
      reportBackgroundFailure(upload.result.then(uploaded => {
        if (!uploaded) return;
        composerStore.finishImagePaste(target.key, id, uploaded);
      }).catch(pasteError => {
        if (imagePasteMountedRef.current && activeTargetRef.current?.key === target.key)
          setError(pasteError instanceof Error ? pasteError.message : String(pasteError));
        throw pasteError;
      }).finally(() => {
        composerStore.finishImagePaste(target.key, id);
      }), 'composer-image-upload');
    }, [composerStore]);

    const swapArrowControls = (control: TerminalControlId) => {
      setControlOrder(order => swapTerminalArrowControls(order, control));
    };

    const renderTerminalControl = (control: TerminalControlId) => {
      if (control === 'backspace') {
        return (
          <BackspaceKey
            key={`backspace-${activeTargetKey}`}
            label={t('terminal.backspaceKey')}
            enabled={ready && keysOwnInput}
            onUse={() => onControlUse(control)}
            send={() => reportBackgroundFailure(sendInput('\u007f'), TERMINAL_INPUT_CONTEXT)}
          />
        );
      }
      const key = TERMINAL_KEYS[control];
      if (key) {
        const fixedIcon = TERMINAL_KEY_ICONS[control];
        const iconicKey = ICONIC_TERMINAL_KEYS[control];
        const useIconicKey =
          preferences.useModifierKeyIcons && Boolean(iconicKey);
        const icon =
          fixedIcon?.icon ?? (useIconicKey ? iconicKey?.icon : undefined);
        return (
          <TerminalKey
            key={control}
            label={key[0]}
            icon={icon}
            accessibilityLabel={
              fixedIcon
                ? t(fixedIcon.accessibilityKey)
                : iconicKey
                ? t(iconicKey.accessibilityKey)
                : undefined
            }
            symbolic={!icon && key[2] === 'symbol'}
            onLongPress={
              terminalArrowControlCanSwap(control)
                ? () => swapArrowControls(control)
                : undefined
            }
            onPress={() => {
              onControlUse(control);
              reportBackgroundFailure(
                sendInput(key[1]),
                TERMINAL_INPUT_CONTEXT,
              );
            }}
          />
        );
      }
      if (control === 'paste') {
        return (
          <TerminalControlButton
            key={control}
            accessibilityLabel={t('terminal.paste')}
            className={TERMINAL_ICON_CONTROL_CLASS}
            variant="secondary"
            onPress={hapticPress(() => {
              onControlUse(control);
              pasteClipboard().catch(reason => setError(String(reason)));
            })}
          >
            <View className={TERMINAL_ICON_BOX_CLASS}>
              <ClipboardPaste
                size={TERMINAL_ICON_SIZE}
                color={appColors.text}
              />
            </View>
          </TerminalControlButton>
        );
      }
      if (control === 'history') {
        return (
          <TerminalControlButton
            key={control}
            accessibilityLabel={t('terminal.history')}
            accessibilityState={{ expanded: historyOpen }}
            className={cn(
              TERMINAL_ICON_CONTROL_CLASS,
              historyOpen && 'border-primary',
            )}
            variant="secondary"
            onPress={() => {
              onControlUse(control);
              if (historyOpen) {
                setHistoryOpen(false);
              } else {
                setSearchOpen(false);
                setHistoryOpen(true);
              }
            }}
          >
            <View className={TERMINAL_ICON_BOX_CLASS}>
              <History
                size={TERMINAL_ICON_SIZE}
                color={historyOpen ? appColors.primary : appColors.text}
              />
            </View>
          </TerminalControlButton>
        );
      }
      if (control === 'chat') {
        if (!chatControl) return null;
        return (
          <TerminalControlButton
            key={control}
            accessibilityLabel={chatControl.accessibilityLabel}
            accessibilityState={{
              busy: chatControl.loading,
              disabled: chatControl.disabled,
              selected: chatControl.active,
            }}
            className={cn(
              TERMINAL_ICON_CONTROL_CLASS,
              chatControl.active && 'border-primary bg-primary/15',
            )}
            disabled={chatControl.disabled}
            variant="secondary"
            onPress={() => {
              onControlUse(control);
              chatControl.onPress();
            }}
          >
            <View className={TERMINAL_ICON_BOX_CLASS}>
              {chatControl.loading ? (
                <AnimatedAgentStatusGlyph
                  status="working"
                  color={appColors.primary}
                  size={TERMINAL_ICON_SIZE}
                />
              ) : chatControl.active ? (
                <SquareTerminal
                  size={TERMINAL_ICON_SIZE}
                  color={appColors.primary}
                />
              ) : (
                <BookOpen size={TERMINAL_ICON_SIZE} color={appColors.text} />
              )}
            </View>
          </TerminalControlButton>
        );
      }
      if (control === 'attach') {
        return (
          <TerminalControlButton
            key={control}
            accessibilityLabel={t('terminal.attach')}
            className={TERMINAL_ICON_CONTROL_CLASS}
            variant="secondary"
            onPress={() => {
              onControlUse(control);
              onRequestAttachment?.();
            }}
          >
            <View className={TERMINAL_ICON_BOX_CLASS}>
              <Paperclip size={TERMINAL_ICON_SIZE} color={appColors.text} />
            </View>
          </TerminalControlButton>
        );
      }
      if (control === 'files') {
        return (
          <TerminalControlButton
            key={control}
            accessibilityLabel={t('terminal.openFiles')}
            className={TERMINAL_ICON_CONTROL_CLASS}
            variant="secondary"
            onPress={() => {
              onControlUse(control);
              onRequestFiles?.();
            }}
          >
            <View className={TERMINAL_ICON_BOX_CLASS}>
              <FolderOpen size={TERMINAL_ICON_SIZE} color={appColors.text} />
            </View>
          </TerminalControlButton>
        );
      }
      if (control === 'github') {
        if (!onRequestGithub) return null;
        return (
          <TerminalControlButton
            key={control}
            accessibilityLabel={githubStatusLabel ?? t('terminal.openGithub')}
            accessibilityHint={githubStatusLabel ? t('github.discovery.retry') : undefined}
            className={TERMINAL_ICON_CONTROL_CLASS}
            disabled={status !== 'connected'}
            variant="secondary"
            onPress={() => {
              onControlUse(control);
              onRequestGithub();
            }}
          >
            <View className={TERMINAL_ICON_BOX_CLASS}>
              {githubDiscovering ? <ActivityIndicator size="small" color={appColors.text} /> : <GitHubMark size={TERMINAL_ICON_SIZE} />}
              {githubStatusLabel && !githubDiscovering && <Text className="absolute -right-1 -top-1 text-xs">!</Text>}
            </View>
          </TerminalControlButton>
        );
      }
      if (control === 'links') {
        return (
          <TerminalControlButton
            key={control}
            accessibilityLabel={t('terminal.scanLinks')}
            className={TERMINAL_ICON_CONTROL_CLASS}
            disabled={status !== 'connected'}
            variant="secondary"
            onPress={() => {
              onControlUse(control);
              onRequestLinks?.();
            }}
          >
            <View className={TERMINAL_ICON_BOX_CLASS}>
              <Globe2 size={TERMINAL_ICON_SIZE} color={appColors.text} />
            </View>
          </TerminalControlButton>
        );
      }
      if (control === 'find') {
        return (
          <TerminalControlButton
            key={control}
            accessibilityLabel={t('terminal.find')}
            accessibilityState={{ selected: searchOpen }}
            className={cn(
              TERMINAL_ICON_CONTROL_CLASS,
              searchOpen && 'border-primary',
            )}
            variant="secondary"
            onPress={() => {
              onControlUse(control);
              setHistoryOpen(false);
              if (chatViewEnabled && composeOpen) {
                closeChatComposer();
                setSearchOpen(true);
              } else {
                if (searchOpen && chatViewEnabled) Keyboard.dismiss();
                setSearchOpen(value => !value);
              }
            }}
          >
            <View className={TERMINAL_ICON_BOX_CLASS}>
              <Search
                size={TERMINAL_ICON_SIZE}
                color={searchOpen ? appColors.primary : appColors.text}
              />
            </View>
          </TerminalControlButton>
        );
      }
      const modifier =
        control === 'ctrl'
          ? {
              value: ctrl,
              setValue: setCtrl,
              icon: ChevronUp,
              label: 'CTRL',
              accessibilityKey: 'terminal.ctrlModifier',
            }
          : control === 'shift'
          ? {
              value: shift,
              setValue: setShift,
              icon: ArrowBigUp,
              label: 'SHIFT',
              accessibilityKey: 'terminal.shiftModifier',
            }
          : control === 'alt'
          ? {
              value: alt,
              setValue: setAlt,
              icon: Option,
              label: 'ALT',
              accessibilityKey: 'terminal.altModifier',
            }
          : null;
      if (!modifier) return null;
      const modifierClassName = cn(
        modifier.value === 'armed' && 'text-primary',
        modifier.value === 'locked' && 'text-primary-foreground',
      );
      return (
        <TerminalControlButton
          key={control}
          accessibilityLabel={t(modifier.accessibilityKey)}
          accessibilityState={{ selected: modifier.value !== 'off' }}
          className={cn(
            preferences.useModifierKeyIcons
              ? TERMINAL_ICON_CONTROL_CLASS
              : TERMINAL_TEXT_CONTROL_CLASS,
            modifier.value === 'armed' && 'border-primary',
            modifier.value === 'locked' &&
              'border-primary bg-primary/70 active:bg-primary/80',
          )}
          delayLongPress={TERMINAL_CONTROL_LONG_PRESS_MS}
          variant="secondary"
          onLongPress={hapticPress(() => modifier.setValue('locked'))}
          onPress={hapticPress(() => {
            onControlUse(control);
            modifier.setValue(value => (value === 'off' ? 'armed' : 'off'));
          })}
        >
          {preferences.useModifierKeyIcons ? (
            <TerminalControlIcon
              icon={modifier.icon}
              className={modifierClassName}
            />
          ) : (
            <TerminalControlLabel
              label={modifier.label}
              className={modifierClassName}
            />
          )}
        </TerminalControlButton>
      );
    };

    const hasDraft = !sendsEnter(composer);
    const renderModeButton = (
      event: ModeButton,
      ModeIcon: LucideIcon,
      accessibilityLabel: string,
      disabled = false,
    ) => {
      const switching = event === 'switch';
      const currentMode = switching ? t(composeOpen ? 'terminal.draftMode' : 'terminal.keysMode') : '';
      const marked = hasDraft && (event === 'show' || (switching && !composeOpen));
      const value = [currentMode, marked && t('terminal.unsentDraft')].filter(Boolean).join(', ');
      return (
        <TerminalControlButton
          testID={`terminal-input-${event}`}
          accessibilityLabel={accessibilityLabel}
          accessibilityValue={value ? { text: value } : undefined}
          accessibilityState={{ disabled }}
          className={cn(TERMINAL_ICON_CONTROL_CLASS, switching && 'w-[84px]')}
          disabled={disabled}
          variant="secondary"
          onPress={press => pressModeButton(event, press)}
        >
          {/* Keep the same touch target as the icon and label change. */}
          <View pointerEvents="none" className="flex-row items-center">
            {switching && (
              <Text className="w-12 text-center text-xs font-semibold text-primary" numberOfLines={1} adjustsFontSizeToFit>
                {currentMode}
              </Text>
            )}
            <View className={TERMINAL_ICON_BOX_CLASS}>
              <ModeIcon size={TERMINAL_ICON_SIZE} color={appColors.text} />
              {marked && (
                <View
                  testID="terminal-draft-marker"
                  className="absolute -right-1 -top-1 size-2.5 rounded-full border border-background bg-primary"
                />
              )}
            </View>
          </View>
        </TerminalControlButton>
      );
    };
    const renderModeButtons = () => {
      if (!activeTarget) return null;
      if (inputMode === 'hidden') {
        return chatViewEnabled || terminalInput.lastOpenMode === 'compose'
          ? renderModeButton('show', MessageCircle, t('terminal.compose'))
          : renderModeButton('show', KeyboardIcon, t('terminal.enableKeyboard'));
      }
      return (
        <>
          {!chatViewEnabled && (composeOpen
            ? renderModeButton('switch', KeyboardIcon, t('terminal.enableKeyboard'))
            : renderModeButton('switch', MessageCircle, t('terminal.compose')))}
          {renderModeButton('hide', KeyboardOff,
            t(composeOpen ? 'terminal.closeCompose' : 'terminal.disableKeyboard'), keyboardPinned)}
        </>
      );
    };

    const calibrationKey = xr?.tracking && (
      <TerminalKey
        label="Set bottom"
        accessibilityLabel="Set bottom here"
        onPress={() => (NativeModules.WhipDevice as { setMotionBottom(angle: number | null): void }).setMotionBottom(null)}
      />
    );

    const composerInputProps = {
      testID: 'terminal-compose-input',
      initialValue: composer.text,
      pasteTargetKey: activeTarget?.key,
      onImagePaste: pasteComposerImage,
      onImagePasteError: (pasteError: Error) => setError(pasteError.message),
      autoFocus: composeOpen && composeFocusRef.current,
      multiline: true,
      textAlignVertical: 'top',
      onChange: Platform.OS === 'ios' ? ({ nativeEvent: { eventCount } }) => {
        lastComposeEdit.current = { input: composeInput(), eventCount };
      } : undefined,
      onChangeText: updateComposeText,
      onFocus: () => {
        if (composerContextRef.current !== composerContext) return;
        composeFocusRef.current = true;
        // Focus asked for before a quick switch back to keys can land after it.
        if (bubbleHandingOver) renderer.current?.focus();
      },
      onBlur: () => {
        if (!bubbleHandingOver && composerContextRef.current === composerContext) composeFocusRef.current = false;
      },
      onSelectionChange: ({ nativeEvent: { selection } }) => {
        if (composerContextRef.current === composerContext)
          composeSelectionRef.current = { context: composerContext, ...selection };
      },
      placeholder: t('terminal.composePlaceholder'),
      placeholderTextColor: composerGlass && !composeExpanded ? appColors.textSecondary : colors.muted,
    } satisfies ComponentProps<typeof ComposerInput>;
    const uploadRows = imagePastePending && activeTarget ? (
      <ComposerUploadRows uploads={composer.imagePastes} glass={composerGlass && normalComposerVisible && !composeExpanded}
        onCancel={id => composerStore.cancelUpload(activeTarget.key, id)} />
    ) : null;
    const composerAccessories = (
      <>
        {uploadRows}
        <ComposerQueueAndAttachments
          messages={composer.queue}
          attachments={composer.attachments}
          onUnqueue={unqueueComposeMessage}
          onRemove={removeComposeAttachment}
          expanded={composeExpanded}
        />
        {composerAgent && (
          <ChatSlashCommands agent={composerAgent} draft={composer.text} glass={composerGlass && !composeExpanded}
            onSelect={command => {
              const key = composerContext.targetKey;
              if (!key || !isComposerCurrent() || composerStore.snapshot(key).text !== composer.text) return;
              replaceComposeText(key, command + ' ');
            }}
          />
        )}
      </>
    );
    const expandedComposer = {
      // The attachment sheet blurs what it covers.
      backdrop: (
        <GlassOverlayHost blurTarget={expandedComposerBlurTarget}>
          <View className="flex-1 bg-terminal-canvas" />
        </GlassOverlayHost>
      ),
      header: (
        <View className="h-14 flex-row items-center gap-2 border-b border-terminal-divider bg-terminal-panel px-2">
          <Button
            testID="terminal-compose-expand"
            accessibilityLabel={t('terminal.collapseComposer')}
            className="size-10 rounded-full px-0"
            variant="ghost"
            onPress={() => setComposeExpanded(false)}
          >
            <Minimize2 size={19} color={colors.text} />
          </Button>
          <View className="min-w-0 flex-1">
            <Text className="font-mono text-[13px] font-bold text-terminal-text">
              {t('terminal.expandedComposerTitle')}
            </Text>
            <Text
              numberOfLines={1}
              className="font-mono text-[9px] text-terminal-muted"
            >
              {title}
            </Text>
          </View>
          <Button
            testID="terminal-compose-send"
            accessibilityLabel={sendLabel}
            className="h-10 flex-row gap-2 rounded-full bg-white px-4"
            disabled={imagePastePending}
            onPress={hapticSend(submitCompose)}
          >
            <SendIcon size={16} color={colors.ink} />
            <Text className="font-mono text-[11px] font-bold text-terminal-ink">
              {enterOnly ? 'ENTER' : 'SEND'}
            </Text>
          </Button>
        </View>
      ),
      footer: (
        <View className="h-14 flex-row items-center border-t border-terminal-divider bg-terminal-panel px-2">
          {renderTerminalControl('esc')}
          <Button
            accessibilityLabel={t('terminal.attach')}
            className="size-10 rounded-full px-0"
            variant="ghost"
            onPress={() => onRequestAttachment?.(expandedComposerBlurTarget)}
          >
            <Paperclip size={19} color={colors.text} />
          </Button>
          <Text className="ml-auto px-2 font-mono text-[9px] text-terminal-muted">
            {t('terminal.composeCharacterCount', {
              count: composer.text.length.toLocaleString(),
            })}
          </Text>
        </View>
      ),
    };

    return (
      <View
        ref={keyboardViewportRef}
        onLayout={onKeyboardViewportLayout}
        collapsable={false}
        accessibilityElementsHidden={!visible || !session || composeExpanded}
        importantForAccessibility={
          visible && session && !composeExpanded ? 'auto' : 'no-hide-descendants'
        }
        pointerEvents={visible && session ? 'auto' : 'none'}
        shouldRasterizeIOS={Platform.OS === 'ios'}
        className={cn(
          'flex-1 bg-transparent',
          !visible && session && 'absolute inset-0',
          !session && 'absolute inset-0 opacity-0',
        )}
      >
        {!compact && <TerminalBackground preferences={preferences} />}
        {!compact && (
          <View className="h-[30px] flex-row items-center gap-2 border-b border-terminal-divider bg-terminal-panel px-3">
            <View className="size-1.5 rounded-full bg-white" />
            <Text
              numberOfLines={1}
              className="flex-1 text-[9px] tracking-[1px] text-terminal-muted"
            >
              {t('terminal.agentTitle', { title, terminalId })}
            </Text>
            {error && (
              <Text className="text-[8px] text-terminal-error">
                {t('terminal.attachFailed')}
              </Text>
            )}
          </View>
        )}
        {searchOpen && !chatViewEnabled && (
          <ChatSearchBar
            label="Search terminal"
            search={{
              query: searchQuery, setQuery: setSearchQuery,
              ready: searchResultsReady,
              error: false, invalid: searchResultsReady && searchResult.invalid,
              results: { matches: searchResult.matches, selected: searchResult.index < 0 ? undefined : searchResult.index, truncated: searchResult.truncated },
              navigate: backwards => moveSearch(backwards ? -1 : 1),
              select: index => renderer.current?.search(searchQuery, searchCase, searchRegex, 0, index),
            }}
            onClose={closeSearch}
            options={<View className="flex-row gap-1">
              <Button accessibilityLabel="Match case" accessibilityState={{ selected: searchCase }} className={cn('h-6 px-2', searchCase && 'bg-primary/20')} variant="ghost" onPress={() => setSearchCase(value => !value)}><Text className="text-xs">Aa</Text></Button>
              <Button accessibilityLabel="Regular expression" accessibilityState={{ selected: searchRegex }} className={cn('h-6 px-2', searchRegex && 'bg-primary/20')} variant="ghost" onPress={() => setSearchRegex(value => !value)}><Text className="text-xs">.*</Text></Button>
            </View>}
          />
        )}
        <View
          className="relative flex-1 overflow-hidden"
          onLayout={Platform.OS === 'android' ? event => {
            const { width, height } = event.nativeEvent.layout;
            setPreview({ width, height });
          } : undefined}
          nativeID={Platform.OS === 'android' && visible && session && chatViewEnabled
            ? 'whip-external-viewport' : undefined}
        >
          {/* Move the full-size canvas; fitting it to the IME reflows the PTY. */}
          <Animated.View
            // Keep this native parent mounted when translation starts or ends;
            // reparenting the WebView drops IME focus and can blank its surface.
            collapsable={false}
            className={xr ? undefined : "flex-1"}
            // Draw the canvas without the phone-only keyboard translation.
            nativeID={Platform.OS === 'android' && terminalViewVisible && session
              ? (xr?.tracking ? 'whip-panning-viewport' : 'whip-external-viewport') : undefined}
            style={xr ? [terminalCanvasStyle, {
              position: 'absolute', width: xr.width, height: xr.height,
              transformOrigin: 'top left', left: (preview.width - xr.width * previewScale) / 2,
            }] : terminalCanvasStyle}
            testID="terminal-surface"
          >
            <TerminalRendererHost
              onAddToComposer={(target, text) => addToComposer(text, target.key)}
              addToComposerLabel={t('terminal.addToChatComposer')}
              onResidencyEnd={onResidencyEnd}
              ref={renderer}
              activeTarget={activeTarget}
              targets={targets}
              visible={visible}
              renderingEnabled={terminalViewVisible}
              retainCanvas={retainCanvas && !screenVisible && !browserVisible && !chatViewEnabled}
              deferPrewarm={deferPrewarm}
              preferences={preferences}
              xrActive={!!xr}
              onInputBack={keyboardPinned
                ? pinInput && keyboardVisible && onXrExit ? () => {
                  renderer.current?.blur();
                  composeInput()?.blur();
                  Keyboard.dismiss();
                  onXrExit();
                } : undefined
                : keysOwnInput ? () => dispatchInput('back') : undefined}
              onXrFontSizeChange={onXrFontSizeChange}
              visualViewport={terminalVisualViewport}
              offlineTranscript={offlineSnapshot.transcript}
              offlineScroll={offlineSnapshot.scroll}
              onReady={() => {
                setReady(true);
              }}
              onInput={async (target, data, permit) => {
                await sendInput(data, target, true, permit);
              }}
              onScroll={(target, direction, lines) => {
                if (target.key === activeTarget?.key) {
                  setScrollPosition(current =>
                    moveTerminalScroll(current, direction, lines),
                  );
                }
              }}
              onScrollActivity={(target, nextScrolling) => {
                if (target.key !== activeTargetRef.current?.key) return;
                if (nextScrolling) beginScroll();
                else endScroll();
              }}
              onOfflineScroll={(target, scroll) => {
                const mutation = offlineBackend.updateScroll(
                  target.key,
                  scroll,
                );
                if (mutation.changed && target.key === activeTarget?.key) {
                  setScrollPosition(mutation.snapshot.scroll);
                }
              }}
              onOfflineSnapshot={(targetKey, serialized) => {
                offlineBackend.updateTranscript(
                  targetKey,
                  terminalSerializedTranscript(serialized),
                );
              }}
              onSearchResult={setSearchResult}
              onLinksScanned={links => onLinksScanned?.(links)}
              onOpenLink={link => onOpenLink?.(link)}
              onPaste={(_target, text) => onHistoryEntry(text)}
              onBufferModeChange={(target, alternate) => {
                if (target.key !== activeTarget?.key) return;
                terminalScrollbarDragRef.current = null;
                pendingTerminalScrollRef.current = null;
                setAlternateScreen(alternate);

              }}
              onVisualScrollState={(target, nextAtVisualBottom) => {
                setVisualBottomByTarget(current =>
                  current[target.key] === nextAtVisualBottom
                    ? current
                    : { ...current, [target.key]: nextAtVisualBottom },
                );
              }}
              onCursorGeometry={(target, bottom, viewportHeight) => {
                if (target.key !== activeTargetRef.current?.key) return;
                setCursorGeometry(current =>
                  current?.targetKey === target.key
                    && current.bottom === bottom
                    && current.viewportHeight === viewportHeight
                    ? current
                    : { targetKey: target.key, bottom, viewportHeight },
                );
              }}
              onProtocolStateChange={(target, state) => {
                if (target.key === activeTarget?.key) setProtocolState(current =>
                  current.kittyKeyboardReportAll === state.kittyKeyboardReportAll ? current : state);
              }}
              onTitleChange={(target, nextTitle) => {
                if (target.key === activeTarget?.key) setReportedTitle(nextTitle);
              }}
              onFontSizeChange={onFontSizeChange}
              onStatus={(target, nextStatus, nextError, reconnectAttempt) => {
                if (
                  nextStatus === 'connected' &&
                  target.key === activeTargetRef.current?.key
                ) {
                  setError(null);
                }
                onStatus(target, nextStatus, nextError, reconnectAttempt);
              }}
              onError={(target, message) => {
                if (target.key === activeTarget?.key) setError(message);
              }}
              style={WEBVIEW_STYLE}
            />
            {scrollThumb && (
              <OverlayScrollbar
                accessibilityLabel="Terminal scroll position"
                heightPercent={scrollThumb.heightPercent}
                insets={terminalScrollingInsets}
                topPercent={scrollThumb.topPercent}
                onAccessibilityAdjust={adjustTerminalScrollbar}
                onDrag={dragTerminalScrollbar}
                onDragEnd={finishTerminalScrollbarDrag}
                onDragStart={beginTerminalScrollbarDrag}
              />
            )}
          </Animated.View>
          {activeTarget &&
            !chatControl &&
            !scrolling &&
            terminalLatestButtonVisible(alternateScreen, atVisualBottom) && (
              <Animated.View
                className="absolute inset-x-0"
                pointerEvents="box-none"
                style={terminalLatestButtonStyle}
              >
                <Button
                  accessibilityLabel="Jump to latest terminal output"
                  className={LATEST_BUTTON_CLASS_NAME}
                  style={latestButtonStyle(appColors)}
                  variant="secondary"
                  size="icon"
                  onPress={jumpTerminalToLatest}
                >
                  <ArrowDown size={LATEST_BUTTON_ICON_SIZE} color={appColors.text} />
                </Button>
              </Animated.View>
            )}
          {(viewportOverlay || chatViewEnabled) && (
            <>
              {chatViewEnabled && (
                <View
                  accessibilityElementsHidden
                  pointerEvents="none"
                  className="absolute inset-0 z-10 bg-background"
                >
                  {viewportOverlayBackground}
                </View>
              )}
              <View
                accessibilityElementsHidden={!chatViewEnabled}
                importantForAccessibility={
                  chatViewEnabled ? 'auto' : 'no-hide-descendants'
                }
                pointerEvents={chatViewEnabled ? 'auto' : 'none'}
                className="absolute inset-0 z-20"
                style={{ opacity: chatViewEnabled ? 1 : 0 }}
              >
                <FloatingWarningOffsetContext.Provider value={latencyWarningVisible ? FLOATING_WARNING_BANNER_HEIGHT : 0}>
                  <ChatComposerSelection.Provider value={addChatSelectionToComposer}>
                    {viewportOverlay}
                  </ChatComposerSelection.Provider>
                </FloatingWarningOffsetContext.Provider>
              </View>
            </>
          )}
        </View>
        <TerminalLatencyWarning
          latencyMs={latencyMs}
          top={0}
          visible={latencyWarningVisible}
        />
        {terminalViewVisible && session && status !== 'connected' && (
          <View
            pointerEvents="box-none"
            className="absolute inset-x-2 z-20"
            style={{ top: 8 }}
          >
            <View className="flex-row items-center gap-2 rounded-lg border border-terminal-divider bg-terminal-panel/95 p-2 shadow-lg">
              <View
                className={cn(
                  'size-2 rounded-full bg-terminal-success',
                  status === 'error' && 'bg-terminal-error',
                )}
              />
              <View className="min-w-0 flex-1">
                <Text
                  numberOfLines={1}
                  className="text-[12px] font-semibold text-terminal-text"
                >
                  {status === 'connecting'
                    ? t('terminal.connecting')
                    : status === 'disconnected'
                    ? t('terminal.reconnecting')
                    : t('terminal.failed')}
                </Text>
                <Text
                  numberOfLines={1}
                  className="text-[9px] text-terminal-muted"
                >
                  {status === 'disconnected' && session.reconnectAttempt > 0
                    ? t('terminal.attempt', {
                        attempt: session.reconnectAttempt,
                        total: 5,
                      })
                    : session.error ||
                      error ||
                      t('terminal.opening', { title })}
                </Text>
              </View>
              <Button
                className="h-8 rounded-full bg-terminal-accent px-3"
                onPress={retryNow}
              >
                <Text className="text-[10px] font-semibold text-terminal-ink">
                  {t('terminal.retry')}
                </Text>
              </Button>
              <Button
                accessibilityLabel={t('terminal.closeSession')}
                className="size-8 rounded-full px-0"
                variant="ghost"
                onPress={onClose}
              >
                <X size={16} color={colors.text} />
              </Button>
            </View>
          </View>
        )}
        {visible && (normalComposerVisible || bubbleHandingOver) && (
          <GlassPortal name={`terminal-composer-${terminalId}`}>
            <View
              // Flattening this view would move the text field to another parent, and its focus to another field.
              collapsable={false}
              accessibilityElementsHidden={bubbleHandingOver}
              accessibilityViewIsModal={composeExpanded}
              importantForAccessibility={bubbleHandingOver ? 'no-hide-descendants' : 'auto'}
              pointerEvents={bubbleHandingOver ? 'none' : 'box-none'}
              style={[StyleSheet.absoluteFill, bubbleHandingOver && { opacity: 0 }]}
            >
              <Animated.View
                collapsable={false}
                className={cn(
                  'absolute inset-x-0',
                  composeExpanded ? 'top-0 bg-terminal-canvas' : chatViewEnabled ? 'px-3' : 'bg-terminal-panel',
                )}
                style={composerStyle}
                onLayout={event => {
                  if (composeExpanded) return;
                  const height = Math.round(event.nativeEvent.layout.height);
                  if (height <= 0) return;
                  setComposerHeight(current =>
                    current === height ? current : height,
                  );
                }}
              >
                <MessageComposer
                  key={composerInputKey}
                  {...composerInputProps}
                  glass={composerGlass}
                  inputRef={composeInputRef}
                  inputClassName={composeExpanded
                    ? 'h-auto min-h-0 flex-1 py-4 font-mono text-[15px] leading-[22px] text-terminal-text'
                    : cn(composerGlass ? 'text-foreground' : 'text-terminal-text',
                      composerDocked && 'placeholder:text-terminal-muted')}
                  fullScreen={composeExpanded ? expandedComposer : undefined}
                  surfaceClassName={cn(
                    !composerGlass && 'border-terminal-divider bg-terminal-surface',
                    composerDocked && 'rounded-none border-x-0',
                  )}
                  actions={{
                    actionColor: colors.text,
                    attachLabel: t('terminal.attach'),
                    expandLabel: t('terminal.expandComposer'),
                    expandTestID: 'terminal-compose-expand',
                    onAttach: () => onRequestAttachment?.(),
                    onExpand: () => setComposeExpanded(true),
                    onSend: submitCompose,
                    sendDisabled: imagePastePending,
                    sendColor: appColors.onPrimary,
                    sendIcon: SendIcon,
                    sendLabel,
                    sendTestID: 'terminal-compose-send',
                  }}
                  beforeInput={composerAccessories}
                />
              </Animated.View>
            </View>
          </GlassPortal>
        )}
        {composerDocked && (
          <Animated.View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className="absolute inset-x-0 bottom-0 bg-terminal-panel"
            style={composerControlBackdropStyle}
          />
        )}
        <Animated.View
          collapsable={false}
          testID={`terminal-input-${inputMode}`}
          pointerEvents="box-none"
          // Back to Herd takes the place of Hide while the keyboard is sliding down.
          onStartShouldSetResponderCapture={inputMode === 'hidden'
            ? touch => isReplacementTap('show', touch)
            : undefined}
          className="absolute inset-x-0 bottom-0 z-30"
          style={controlBarStyle}
          onLayout={event => {
            const height = Math.round(event.nativeEvent.layout.height);
            if (height <= 0) return;
            setControlBarHeight(current =>
              current === height ? current : height,
            );
          }}
        >
          {!normalComposerVisible && uploadRows}
          <View pointerEvents="box-none" className="flex-row items-center"
            style={{ paddingTop: 7, paddingBottom: 7 + bottomSafeAreaInset }}>
            <View className="flex-row items-center gap-[5px] pl-1.5">{renderModeButtons()}</View>
            {inputMode === 'hidden' && sessionControls}
            {(inputMode !== 'hidden' || chatViewEnabled || xr?.tracking) && (
              <View className="ml-1 flex-1 flex-row items-center border-l border-border">
                <ScrollView
                  {...controlScroll}
                  testID={inputMode === 'keys' ? 'terminal-key-row' : undefined}
                  horizontal
                  keyboardShouldPersistTaps="always"
                  showsHorizontalScrollIndicator={false}
                  className="flex-1"
                  contentContainerClassName="items-center gap-[5px] px-[5px]"
                >
                  {!xr?.calibrated && calibrationKey}
                  {controlOrder
                    .filter(control => terminalControlIsVisible(control, inputMode, chatViewEnabled))
                    .map(renderTerminalControl)}
                  {xr?.calibrated && calibrationKey}
                </ScrollView>
                <Text accessible={false} pointerEvents="none" className="w-3.5 text-center text-xl text-muted-foreground">
                  {canScrollRight ? '›' : ''}
                </Text>
              </View>
            )}
          </View>
        </Animated.View>
        <Modal
          animationType="fade"
          onRequestClose={() => setHistoryOpen(false)}
          statusBarTranslucent
          transparent
          visible={visible && historyOpen}
        >
          {historyOpen && <View className="flex-1 justify-end bg-black/50">
            <Pressable
              accessibilityLabel={t('terminal.closeHistory')}
              className="flex-1"
              onPress={() => setHistoryOpen(false)}
            />
            <GlassSurface
              {...APP_FROSTED_GLASS_SURFACE_PROPS}
              className="rounded-t-3xl px-4 pt-3"
              fallbackClassName="bg-background"
              style={{ paddingBottom: Math.max(16, bottomSafeAreaInset) }}
            >
              <View className="mb-2 flex-row items-center">
                <View className={cn('size-10 items-center justify-center rounded-full', appGlassEnabled ? 'bg-muted/40' : 'bg-muted')}>
                  <History size={18} color={appColors.text} />
                </View>
                <View className="min-w-0 flex-1 px-3">
                  <Text className="text-[17px] font-bold text-foreground">
                    {t('terminal.historyTitle')}
                  </Text>
                  <Text className="text-[11px] text-muted-foreground">
                    {t('terminal.historyCopy')}
                  </Text>
                </View>
                <Button
                  accessibilityLabel={t('terminal.closeHistory')}
                  className="size-10 rounded-full px-0"
                  variant="ghost"
                  onPress={() => setHistoryOpen(false)}
                >
                  <X size={19} color={appColors.text} />
                </Button>
              </View>
              {historyEntries.length === 0 ? (
                <View className="h-32 items-center justify-center px-6">
                  <Text className="text-center text-[13px] text-muted-foreground">
                    {t('terminal.historyEmpty')}
                  </Text>
                </View>
              ) : (
                <ScrollView
                  className="max-h-[420px]"
                  keyboardShouldPersistTaps="always"
                  showsVerticalScrollIndicator={false}
                >
                  {historyEntries.map((entry, index) => (
                    <Button
                      key={entry}
                      accessibilityLabel={t('terminal.useHistoryEntry', {
                        text: entry,
                      })}
                      className={cn(
                        'min-h-12 justify-start rounded-none px-2.5 py-2.5',
                        index > 0 && 'border-t border-border',
                      )}
                      variant="ghost"
                      onPress={() => selectHistoryEntry(entry)}
                    >
                      <Text
                        numberOfLines={3}
                        className="flex-1 text-left font-mono text-[14px] leading-5 text-foreground"
                        style={{ fontFamily: terminalFontFamily }}
                      >
                        {entry}
                      </Text>
                    </Button>
                  ))}
                </ScrollView>
              )}
            </GlassSurface>
          </View>}
        </Modal>
      </View>
    );
  },
);

function ComposerQueueAndAttachments({
  messages,
  attachments,
  onUnqueue,
  onRemove,
  expanded = false,
}: {
  messages: readonly QueuedComposerMessage[];
  attachments: readonly ComposeAttachment[];
  onUnqueue: (id: string) => void;
  onRemove: (id: number) => void;
  expanded?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <QueuedMessagesStrip
        messages={messages}
        label={t('terminal.outbox')}
        queuedLabel={t('terminal.queued')}
        sendingLabel={t('terminal.sending')}
        retryingLabel={t('terminal.retrying')}
        unqueueLabel={t('terminal.unqueue')}
        onUnqueue={onUnqueue}
        expanded={expanded}
      />
      <ComposeAttachmentsStrip
        attachments={attachments}
        removeLabel={t('terminal.removeAttachment')}
        onRemove={onRemove}
        expanded={expanded}
      />
    </>
  );
}

function QueuedMessagesStrip({
  messages,
  label,
  queuedLabel,
  sendingLabel,
  retryingLabel,
  unqueueLabel,
  onUnqueue,
  expanded = false,
}: {
  messages: readonly QueuedComposerMessage[];
  label: string;
  queuedLabel: string;
  sendingLabel: string;
  retryingLabel: string;
  unqueueLabel: string;
  onUnqueue: (id: string) => void;
  expanded?: boolean;
}) {
  if (!messages.length) return null;
  return (
    <View
      className={cn(
        expanded
          ? 'border-b border-terminal-divider px-3 py-3'
          : 'border-b border-terminal-divider px-2 py-2',
      )}
    >
      <Text className="mb-1.5 font-mono text-[9px] font-bold uppercase tracking-widest text-terminal-muted">
        {label} · {messages.length}
      </Text>
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        showsHorizontalScrollIndicator={false}
        contentContainerClassName="gap-2"
      >
        {messages.map(message => (
          <View
            key={message.id}
            className="h-12 w-56 flex-row items-center gap-2 rounded-md border border-terminal-divider bg-terminal-surface px-2"
          >
            <View className="min-w-0 flex-1">
              <Text
                numberOfLines={1}
                className="font-mono text-[10px] text-terminal-text"
              >
                {message.historyEntry}
              </Text>
              <Text
                numberOfLines={1}
                className={cn(
                  'font-mono text-[8px] text-terminal-muted',
                  message.error && 'text-terminal-error',
                )}
              >
                {message.sending
                  ? sendingLabel
                  : message.error
                  ? `${retryingLabel}: ${message.error}`
                  : queuedLabel}
              </Text>
            </View>
            <Button
              accessibilityLabel={unqueueLabel}
              className="size-8 rounded-full px-0"
              disabled={message.sending}
              variant="ghost"
              onPress={() => onUnqueue(message.id)}
            >
              <Undo2
                size={15}
                color={message.sending ? colors.muted : colors.text}
              />
            </Button>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

function ComposeAttachmentsStrip({
  attachments,
  expanded = false,
  removeLabel,
  onRemove,
}: {
  attachments: readonly ComposeAttachment[];
  expanded?: boolean;
  removeLabel: string;
  onRemove: (id: number) => void;
}) {
  if (attachments.length === 0) return null;
  return (
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="always"
      showsHorizontalScrollIndicator={false}
      className={cn(
        'flex-grow-0',
        expanded ? 'border-b border-terminal-divider px-3 py-3' : 'mx-2 mt-2',
      )}
      contentContainerClassName="gap-2"
    >
      {attachments.map(attachment => (
        <View
          key={attachment.id}
          className="relative size-16 overflow-hidden rounded-lg border border-terminal-divider bg-terminal-surface"
        >
          {attachment.previewUri ? (
            <Image
              className="size-full"
              resizeMode="cover"
              source={{ uri: attachment.previewUri }}
            />
          ) : (
            <View className="size-full items-center justify-center">
              <Paperclip size={23} color={colors.muted} />
            </View>
          )}
          <Button
            accessibilityLabel={removeLabel}
            className="absolute right-0 top-0 size-11 items-end justify-start rounded-none bg-transparent p-0 active:bg-transparent"
            onPress={() => onRemove(attachment.id)}
          >
            <View className="size-6 items-center justify-center rounded-full bg-black/75">
              <X size={13} color="#fff" />
            </View>
          </Button>
        </View>
      ))}
    </ScrollView>
  );
}

function TerminalControlButton(props: ButtonProps) {
  return <Button hitSlop={TERMINAL_CONTROL_HIT_SLOP} {...props} />;
}

/** Works even when the system keyboard stops offering deletion at an empty editor. */
function BackspaceKey({ label, enabled, onUse, send }: {
  label: string;
  enabled: boolean;
  onUse: () => void;
  send: () => void;
}) {
  const repeat = useRef<ReturnType<typeof setInterval> | null>(null);
  const stop = useCallback(() => {
    if (repeat.current !== null) clearInterval(repeat.current);
    repeat.current = null;
  }, []);
  useLayoutEffect(() => {
    if (!enabled) return;
    const subscription = AppState.addEventListener('change', stop);
    return () => {
      stop();
      subscription.remove();
    };
  }, [enabled, stop]);
  const press = hapticPress(() => {
    onUse();
    send();
  });
  return (
    <TerminalControlButton
      accessibilityLabel={label}
      className={TERMINAL_ICON_CONTROL_CLASS}
      disabled={!enabled}
      variant="secondary"
      delayLongPress={TERMINAL_CONTROL_LONG_PRESS_MS}
      onPress={press}
      onLongPress={() => {
        stop();
        press();
        repeat.current = setInterval(send, 80);
      }}
      onPressOut={stop}
    >
      <TerminalControlIcon icon={Delete} />
    </TerminalControlButton>
  );
}

function TerminalKey({
  label,
  icon,
  accessibilityLabel,
  symbolic = false,
  onLongPress,
  onPress,
}: {
  label: string;
  icon?: LucideIcon;
  accessibilityLabel?: string;
  symbolic?: boolean;
  onLongPress?: () => void;
  onPress: () => void;
}) {
  return (
    <TerminalControlButton
      accessibilityLabel={accessibilityLabel}
      className={
        icon || symbolic
          ? TERMINAL_ICON_CONTROL_CLASS
          : TERMINAL_TEXT_CONTROL_CLASS
      }
      delayLongPress={TERMINAL_CONTROL_LONG_PRESS_MS}
      variant="secondary"
      onLongPress={onLongPress ? hapticPress(onLongPress) : undefined}
      onPress={hapticPress(onPress)}
    >
      {icon ? (
        <TerminalControlIcon icon={icon} />
      ) : (
        <TerminalControlLabel label={label} symbolic={symbolic} />
      )}
    </TerminalControlButton>
  );
}

function TerminalControlIcon({
  icon,
  className,
}: {
  icon: LucideIcon;
  className?: string;
}) {
  return (
    <View className={TERMINAL_ICON_BOX_CLASS}>
      <Icon as={icon} size={TERMINAL_ICON_SIZE} className={className} />
    </View>
  );
}

function TerminalControlLabel({
  label,
  symbolic = false,
  className,
}: {
  label: string;
  symbolic?: boolean;
  className?: string;
}) {
  const text = (
    <Text
      allowFontScaling={false}
      numberOfLines={1}
      className={cn(
        'text-center font-mono font-bold text-foreground',
        symbolic ? 'text-[18px] leading-5' : 'text-[12px] leading-4',
        className,
      )}
      style={TERMINAL_CONTROL_LABEL_STYLE}
    >
      {label}
    </Text>
  );
  return symbolic ? (
    <View className={TERMINAL_ICON_BOX_CLASS}>{text}</View>
  ) : (
    text
  );
}
