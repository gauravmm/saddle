import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type RefObject,
} from 'react';
import PanelLeft from 'lucide-react-native/icons/panel-left';
import PanelLeftClose from 'lucide-react-native/icons/panel-left-close';
import type { SpacesSidebar } from '../hooks/useSpacesSidebar';
import { useViewedAgent } from '../hooks/useViewedAgent';
import { suppressAgentAlertsForPane } from '../services/alerts';
import { useGithubRepository } from '../hooks/useGithubRepository';
import { useSshShellDirectory } from '../hooks/useSshShellDirectory';
import { WarmScreenReveal } from './ScreenUpdates';
import { SessionExitGesture } from './SessionExitGesture';
import { EdgeBackGesture } from './EdgeBackGesture';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import Globe2 from 'lucide-react-native/icons/earth';
import SquareTerminal from 'lucide-react-native/icons/square-terminal';
import X from 'lucide-react-native/icons/x';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Modal,
  Pressable,
  Platform,
  ScrollView,
  View,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import type { AppSessionProjection, RuntimeTransferProgress } from 'react-native-saddle-ssh';
import WebView from 'react-native-webview';
import { browserRegistry } from '../browser/registry';
import { supportsBrowserControl } from '../browser/native';
import { OpenBrowserButton } from '../browser/OpenBrowserButton';
import { BrowserTunnelingSetting } from '../browser/BrowserTunnelingSetting';
import { browserTunnels } from '../browser/tunnelPreferences';
import {
  orderByAgentStatusPriority,
  tabAgentStateChangeSequence,
} from '@/src/herdQueue';
import { runWithInFlightGuard } from '@/src/lib/inFlightSubmission';
import { cn } from '@/src/lib/utils';
import {
  activateCreatedTabLocally,
  includePendingCreatedSelection,
  reconcilePendingCreatedSelection,
  serverFocusMatchesPendingPane,
  shouldFollowServerTerminalFocus,
  type CreatedTabFocusResult,
} from '@/src/lib/terminalFocus';
import { terminalWebLinkTarget } from '@/src/lib/terminalLinks';
import { terminalInputPaused, type TerminalRenderTarget, type TerminalReopen } from '@/src/lib/terminalRenderer';
import type { ComposerDraftRequest } from '../lib/composerDraftRequest';
import type { TerminalComposerStore } from '../lib/terminalComposerStore';
import {
  resolveTerminalVolumeKeyAction,
  type TerminalVolumeKey,
} from '@/src/lib/volumeKeys';
import {
  TERMINAL_CONTROL_HIT_SLOP,
  TERMINAL_ICON_CONTROL_CLASS,
  type TerminalControlId,
  type TerminalControlUsage,
} from '../lib/terminalControls';
import {
  activePaneForTerminal,
} from '../lib/paneStatus';
import type { HerdrClient } from '../services/HerdrClient';
import { terminalTabSelectionStarted, withAppPerformanceTrace } from '../services/performanceTrace';
import { reportBackgroundFailure } from '../services/backgroundOperations';
import type { TerminalSessionsState } from '../terminalSessions';
import type { TerminalSessionStatus } from '../terminalSessions';
import type { TerminalPreferences } from '../services/devicePreferences';
import { addTerminalVolumeKeyListener } from '../services/volumeKeys';
import {
  sessionTabGlassStyle,
  statusColor,
  useTheme,
} from '../theme';
import type { HerdrSnapshot, PaneInfo, TabInfo } from '../types';
import { hapticPress } from './app-ui';
import { TerminalTabRail, type TerminalTab } from './TerminalTabRail';
import { AppAlertPopup, type AppAlertContent } from './AppAlertPopup';
import { AttachmentPasteSheet } from './AttachmentPasteSheet';
import type { UploadedAttachment } from '../services/attachmentUpload';
import {
  ResourceEditorField,
  ResourceEditorSheet,
} from './ResourceEditorSheet';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Text } from './ui/text';
import { terminalThemeClass, useTerminalScheme } from '../lib/terminalPalette';
import { TerminalBackground } from './TerminalBackground';
import { TerminalScreen } from './TerminalScreen';
import { GlassSurface, useAppGlassEnabled } from './GlassSurface';
import { APP_FROSTED_GLASS_SURFACE_PROPS, appGlassBackgroundClassName, appGlassModalPresentation } from '../lib/appGlass';

interface Props {
  sidebar?: SpacesSidebar;
  attentionVisible?: boolean;
  hostId: string;
  hostSessionId: string;
  hostReady?: boolean;
  paneRoutes?: NonNullable<AppSessionProjection['paneRoutes']>;
  reopen?: TerminalReopen;
  visible: boolean;
  retainCanvas?: boolean;
  snapshot: HerdrSnapshot;
  client: HerdrClient | null;
  terminalState: TerminalSessionsState;
  terminalTargets: readonly TerminalRenderTarget[];
  latencyMs: number | null;
  latencyWarningActive: boolean;
  onOpenPane: (pane: PaneInfo) => void;
  onActivateTerminal: (pane: PaneInfo) => void;
  onOpenSshShell: (title?: string) => void;
  onSelectSshShell: (terminalId: string) => void;
  onRenameSshShell: (terminalId: string, title: string) => void;
  onCloseTerminal: (terminalId: string) => void;
  onTerminalStatus: (
    hostSessionId: string,
    terminalId: string,
    status: TerminalSessionStatus,
    error?: string,
    reconnectAttempt?: number,
  ) => void;
  onXrFontSizeChange?: (size: number) => void;
  onTerminalFontSizeChange: (
    hostSessionId: string,
    terminalId: string,
    fontSize: number,
  ) => void;
  terminalPreferences: TerminalPreferences;
  terminalControlUsage: TerminalControlUsage;
  terminalHistory: readonly string[];
  onOpenFiles: (terminalId: string) => void;
  composerDraftRequest?: ComposerDraftRequest;
  onComposerDraftConsumed?: (id: number) => void;
  composerStore: TerminalComposerStore;
  onTerminalControlUse: (control: TerminalControlId) => void;
  onTerminalHistoryEntry: (entry: string) => void;
  onInteraction: (tabId: string) => void;
  onExit: () => void;
}

type EditorTarget =
  | { mode: 'tab' | 'ssh-tab' | 'rename-tab' }
  | { mode: 'rename-ssh-tab'; terminalId: string }
  | { mode: 'rename-pane'; paneId: string };

type EditorState = { name: string } & (EditorTarget | { mode: null });

type EditorAction =
  | { type: 'opened'; target: EditorTarget; name?: string }
  | { type: 'name-changed'; name: string }
  | { type: 'closed' };

const CLOSED_EDITOR: EditorState = { mode: null, name: '' };

function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'opened':
      return { ...action.target, name: action.name ?? '' };
    case 'name-changed':
      return state.mode === null ? state : { ...state, name: action.name };
    case 'closed':
      return CLOSED_EDITOR;
  }
}

type PendingFocus = {
  previousId: string | null;
};

interface BrowserWebViewHandle {
  goBack: () => void;
}

const BROWSER_WEBVIEW_STYLE = { flex: 1 } as const;
export function SessionScreen(props: Props) {
  const contentKey = (props.visible || props.retainCanvas) && props.terminalState.activeTerminalId
    ? JSON.stringify([props.hostSessionId, props.client?.activeNative?.runtimeIncarnation, props.terminalState.activeTerminalId])
    : null;
  return (
    <WarmScreenReveal active={props.visible} contentKey={contentKey}>
      {deferRefresh => <SessionContent {...props} deferRefresh={deferRefresh} />}
    </WarmScreenReveal>
  );
}

function SessionContent({
  sidebar,
  deferRefresh,
  hostId,
  hostSessionId,
  hostReady = true,
  paneRoutes,
  reopen,
  visible,
  retainCanvas,
  attentionVisible = true,
  snapshot,
  client,
  terminalState,
  terminalTargets,
  latencyMs,
  latencyWarningActive,
  onActivateTerminal,
  onOpenSshShell,
  onSelectSshShell,
  onRenameSshShell,
  onCloseTerminal,
  onTerminalStatus,
  onXrFontSizeChange,
  onTerminalFontSizeChange,
  terminalPreferences,
  terminalControlUsage,
  terminalHistory,
  onOpenFiles,
  composerStore,
  composerDraftRequest,
  onComposerDraftConsumed,
  onTerminalControlUse,
  onTerminalHistoryEntry,
  onInteraction,
  onExit,
}: Props & { deferRefresh: boolean }) {
  const { colors } = useTheme();
  const scheme = useTerminalScheme();
  const { t } = useTranslation();
  const appGlassEnabled = useAppGlassEnabled();
  const safeAreaInsets = useSafeAreaInsets();
  const focusedWorkspace =
    snapshot.workspaces.find(item => item.focused) || snapshot.workspaces[0];
  const [workspaceId, setWorkspaceId] = useState(
    focusedWorkspace?.workspace_id || '',
  );
  const [tabId, setTabId] = useState(focusedWorkspace?.active_tab_id || '');
  const [pendingCreatedSelection, setPendingCreatedSelection] =
    useState<CreatedTabFocusResult | null>(null);
  const [editor, dispatchEditor] = useReducer(editorReducer, CLOSED_EDITOR);
  const { mode: editorMode, name } = editor;
  const [busy, setBusy] = useState(false);
  const clientRuntime = client?.activeNative;
  const browserRuntimeIdRef = useRef(clientRuntime?.runtimeId);
  if (clientRuntime) browserRuntimeIdRef.current = clientRuntime.runtimeId;
  const [shellMenuOpen, setShellMenuOpen] = useState(false);
  const closeShellMenu = () => setShellMenuOpen(false);
  useEffect(() => {
    if (!visible) setShellMenuOpen(false);
  }, [visible]);
  const [appAlert, setAppAlert] = useState<AppAlertContent | null>(null);
  const [linkScanRequest, setLinkScanRequest] = useState(0);
  const [linksOpen, setLinksOpen] = useState(false);
  const [terminalLinks, setTerminalLinks] = useState<string[]>([]);
  const [linksBusy, setLinksBusy] = useState(false);
  const [linksError, setLinksError] = useState<string | null>(null);
  const [browserUrl, setBrowserUrl] = useState<string | null>(null);
  const [browserDisplayUrl, setBrowserDisplayUrl] = useState('');
  const [browserCanGoBack, setBrowserCanGoBack] = useState(false);
  const [browserLoading, setBrowserLoading] = useState(false);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [attachmentBlurTarget, setAttachmentBlurTarget] = useState<RefObject<ViewInstance | null>>();
  const [attachmentTarget, setAttachmentTarget] = useState<TerminalRenderTarget | null>(null);
  const [appActive, setAppActive] = useState(() => AppState.currentState !== 'background');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setAppActive(state === 'active');
    });
    return () => subscription.remove();
  }, []);
  const pasteSequence = useRef(0);
  const [pendingPastes, setPendingPastes] = useState<{
    id: number;
    hostSessionId: string;
    terminalId: string;
    text: string;
  }[]>([]);
  const consumePaste = useCallback((id: number) => {
    setPendingPastes(current => current.filter(request => request.id !== id));
  }, []);
  useEffect(() => {
    if (!pendingPastes.length) return;
    setPendingPastes(current => {
      const retained = current.filter(request => request.hostSessionId === hostSessionId &&
        terminalState.sessions.some(session => session.terminalId === request.terminalId));
      return retained.length === current.length ? current : retained;
    });
  }, [hostSessionId, pendingPastes.length, terminalState.sessions]);
  const browserWebView = useRef<BrowserWebViewHandle | null>(null);
  const browserRequestRef = useRef(0);
  const pendingPaneFocus = useRef<string | null>(null);
  const lastActivePaneId = useRef<string | null>(null);
  const pendingFocus = useRef<PendingFocus | null>(null);
  const mutationInFlight = useRef(false);
  const completionAcknowledgements = useRef(
    new Map<string, NonNullable<HerdrClient['activeNative']>>(),
  );

  const showAppAlert = useCallback((title: string, error: unknown) => {
    setAppAlert({ title, message: String(error) });
  }, []);

  const showHerdrError = useCallback(
    (error: unknown) => {
      showAppAlert(t('herd.commandFailed'), error);
    },
    [showAppAlert, t],
  );

  const workspace =
    snapshot.workspaces.find(item => item.workspace_id === workspaceId) ||
    focusedWorkspace;
  const selectableResources = includePendingCreatedSelection(
    snapshot,
    pendingCreatedSelection,
  );
  const tabs = orderByAgentStatusPriority(
    selectableResources.tabs.filter(
      // Herdr keeps empty layout tabs after the last shell exits.
      item => item.workspace_id === workspace?.workspace_id && item.pane_count !== 0,
    ),
    item => item.agent_status,
    item => tabAgentStateChangeSequence(item, snapshot.agents),
  );
  const selectedTab =
    tabs.find(item => item.tab_id === tabId) ||
    tabs.find(item => item.focused) ||
    tabs[0];
  const editorTitle =
    editorMode === 'rename-tab' || editorMode === 'rename-ssh-tab'
      ? t('session.renameTab')
      : editorMode === 'rename-pane'
      ? t('session.renamePane')
      : t('session.newTab');
  const editorContext =
    editorMode === 'ssh-tab' || editorMode === 'rename-ssh-tab'
      ? t('terminal.sshShell')
      : editorMode === 'rename-pane'
      ? selectedTab?.label || selectedTab?.tab_id
      : workspace?.label || workspace?.workspace_id;
  const panes = selectableResources.panes.filter(
    item => item.tab_id === selectedTab?.tab_id,
  );
  const serverWorkspace =
    snapshot.workspaces.find(item => item.focused) || snapshot.workspaces[0];
  const serverTab =
    snapshot.tabs.find(
      item =>
        item.workspace_id === serverWorkspace?.workspace_id &&
        item.tab_id === serverWorkspace.active_tab_id,
    ) ||
    snapshot.tabs.find(
      item =>
        item.workspace_id === serverWorkspace?.workspace_id && item.focused,
    );
  const serverPane =
    snapshot.panes.find(
      item => item.tab_id === serverTab?.tab_id && item.focused,
    ) || snapshot.panes.find(item => item.tab_id === serverTab?.tab_id);
  const serverWorkspaceId = serverWorkspace?.workspace_id || '';
  const serverTabId = serverTab?.tab_id || '';
  const serverPaneId = serverPane?.pane_id || '';
  const pendingCreatedPaneId =
    pendingCreatedSelection?.tab.workspace_id === workspaceId &&
    pendingCreatedSelection.tab.tab_id === tabId
      ? pendingCreatedSelection.root_pane.pane_id
      : null;
  const selectedPane =
    panes.find(item => item.terminal_id === terminalState.activeTerminalId) ||
    panes.find(item => item.focused) ||
    panes[0];
  const activeTerminalSession = terminalState.sessions.find(
    session => session.terminalId === terminalState.activeTerminalId,
  );
  const sshTabsVisible = activeTerminalSession?.kind === 'ssh' || !workspace;
  const visibleTabs: TerminalTab[] = sshTabsVisible
    ? terminalState.sessions
        .filter(session => session.kind === 'ssh')
        .map(session => ({
          id: session.terminalId,
          label: session.title,
          agentStatus: 'idle',
          status: session.status,
          paneCount: 1,
        }))
    : tabs.map(tab => ({
        id: tab.tab_id,
        label: tab.label || tab.tab_id,
        agentStatus: tab.agent_status,
        status: terminalState.sessions.find(session =>
          selectableResources.panes.some(
            pane => pane.tab_id === tab.tab_id && pane.terminal_id === session.terminalId,
          ),
        )?.status,
        paneCount: tab.pane_count,
        herdrTab: tab,
      }));
  const selectedVisibleTabId = sshTabsVisible
    ? terminalState.activeTerminalId
    : selectedTab?.tab_id;
  const activePane = activePaneForTerminal(
    selectableResources.panes,
    terminalState.sessions,
    terminalState.activeTerminalId,
  );
  const activePaneId = activePane?.pane_id;
  // Herdr forwards terminal traffic. SFTP and repository discovery use the SSH machine itself.
  const route = activePaneId ? paneRoutes?.[activePaneId] : undefined;
  const activeTarget =
    terminalTargets.find(
      target =>
        target.hostSessionId === hostSessionId &&
        target.session.terminalId === activeTerminalSession?.terminalId,
    ) || null;
  const viaGateway = activeTarget?.route?.forwarded ?? (!!route && route.ownerSessionId !== hostSessionId);
  const requireDirectFiles = useCallback(() => {
    showAppAlert(t('terminal.directFilesTitle'), t('terminal.directFilesCopy'));
  }, [showAppAlert, t]);
  const activePaneWorkspaceId = activePane?.workspace_id;
  const activePaneTabId = activePane?.tab_id;
  const shellDirectory = useSshShellDirectory(client, activePane ? undefined : activeTerminalSession?.terminalId);
  const github = useGithubRepository(client, activePane ? [
    activePane.foreground_cwd,
    activePane.cwd,
    snapshot.workspaces.find(item => item.workspace_id === activePane.workspace_id)?.worktree?.checkout_path,
  ] : [shellDirectory], !viaGateway && visible && activeTerminalSession?.status === 'connected', activeTerminalSession?.terminalId);
  useEffect(() => {
    if (client || !activePaneId) return;
    setWorkspaceId(activePaneWorkspaceId || '');
    setTabId(activePaneTabId || '');
  }, [activePaneId, activePaneTabId, activePaneWorkspaceId, client]);
  const viewedNative = activeTarget?.client.activeNative ?? undefined;
  const shellForeground = attentionVisible && visible && appActive && !browserUrl && !attachmentsOpen &&
    !linksOpen && editorMode === null && !appAlert;
  const viewedTerminal = shellForeground && !terminalInputPaused(activeTarget) &&
    activeTarget?.session.kind === 'herdr' && activeTarget.session.status === 'connected'
    ? activeTarget.session.terminalId : undefined;
  const viewedPaneId = viewedTerminal ? activeTarget?.session.paneId : undefined;
  useViewedAgent(viewedNative, viewedTerminal);
  useLayoutEffect(() => {
    if (!viewedPaneId) return;
    return suppressAgentAlertsForPane('viewed-pane', hostSessionId, viewedPaneId);
  }, [hostSessionId, viewedPaneId]);
  const followServerFocus = activeTerminalSession?.kind !== 'ssh' &&
    shouldFollowServerTerminalFocus(visible, activePane?.pane_id || null);
  const registerInteraction = (
    target: TerminalRenderTarget | null = activeTarget,
  ) => {
    if (!target || target.session.kind === 'ssh' || terminalInputPaused(target)) return;
    const pane = selectableResources.panes.find(
      item => item.pane_id === target.session.paneId,
    );
    const interactionTabId = pane?.tab_id || selectedTab?.tab_id;
    if (interactionTabId) onInteraction(interactionTabId);

    if (
      !visible || !appActive || target.hostSessionId !== hostSessionId ||
      pane?.agent_status !== 'done'
    ) return;
    const native = client?.activeNative;
    if (!native || completionAcknowledgements.current.get(target.key) === native) return;
    const host = native.hostState();
    const livePane = host.snapshot?.panes.find(
      item => item.terminal_id === target.session.terminalId,
    );
    if (
      host.syncStatus !== 'synced' || host.freshness !== 'fresh' ||
      livePane?.pane_id !== pane?.pane_id || livePane?.agent_status !== 'done'
    ) return;

    // Acknowledge through Herdr so every client receives its seen/idle status.
    completionAcknowledgements.current.set(target.key, native);
    reportBackgroundFailure(
      native.requestHerdrApi({
        method: 'pane.focus',
        params: { pane_id: livePane.pane_id },
      }).finally(() => {
        if (completionAcknowledgements.current.get(target.key) === native) {
          completionAcknowledgements.current.delete(target.key);
        }
      }),
      'session-completion-acknowledge',
    );
  };

  const scanTerminalLinks = () => {
    browserRequestRef.current += 1;
    setLinksOpen(true);
    setBrowserUrl(null);
    setTerminalLinks([]);
    setLinksError(null);
    setLinksBusy(true);
    setLinkScanRequest(value => value + 1);
  };

  const dismissLinks = () => {
    browserRequestRef.current += 1;
    setLinksOpen(false);
    setBrowserUrl(null);
    setBrowserCanGoBack(false);
  };

  const leaveBrowser = () => {
    browserRequestRef.current += 1;
    setBrowserUrl(null);
    setBrowserCanGoBack(false);
    setBrowserLoading(false);
  };
  const backFromBrowser = () => browserCanGoBack
    ? browserWebView.current?.goBack()
    : leaveBrowser();

  const openNativeBrowser = () => {
    if (!supportsBrowserControl() || !client) return undefined;
    const shared = browserRegistry.forPane(client.native.runtimeId, activePane?.pane_id);
    const sessionId = shared?.identity.sessionId || 'manual-' + hostSessionId + '-' + (activePane?.terminal_id || 'shell');
    const entry = shared || browserRegistry.ensure({
      runtimeId: client.native.runtimeId,
      sessionId,
      paneId: activePane?.pane_id || '',
      terminalId: activePane?.terminal_id || '',
    }, client.native);
    if (!entry.controller.tabs.length) entry.controller.newTab();
    browserRegistry.open(entry.identity.sessionId);
    setLinksOpen(false);
    return entry;
  };
  const openWebLink = async (value: string) => {
    const request = ++browserRequestRef.current;
    setLinksBusy(true);
    setLinksError(null);
    try {
      const target = terminalWebLinkTarget(value);
      const entry = openNativeBrowser();
      if (entry) {
        await browserRegistry.openLink(entry.identity.sessionId, target.url);
        return;
      }
      setLinksOpen(true);
      await browserTunnels.load();
      if (browserTunnels.tunneling(hostId)) {
        throw new Error(t('browser.tunnelingUnavailable'));
      }
      if (request !== browserRequestRef.current) return;
      setBrowserDisplayUrl(target.url);
      setBrowserUrl(target.url);
      setBrowserCanGoBack(false);
      setBrowserLoading(true);
    } catch (reason) {
      if (request === browserRequestRef.current) setLinksError(String(reason));
    } finally {
      if (request === browserRequestRef.current) setLinksBusy(false);
    }
  };

  const handleOpenWebLink = (url: string) => {
    reportBackgroundFailure(openWebLink(url), 'web-link-open');
  };

  useEffect(
    () => () => {
      browserRequestRef.current += 1;
    },
    [client],
  );

  useEffect(() => {
    pendingPaneFocus.current = null;
    lastActivePaneId.current = null;
    pendingFocus.current = null;
    setPendingCreatedSelection(null);
    browserRequestRef.current += 1;
    dispatchEditor({ type: 'closed' });
    setAppAlert(null);
    setLinksOpen(false);
    setBrowserUrl(null);
    setBrowserCanGoBack(false);
    setBrowserLoading(false);
    setAttachmentsOpen(false);
    setAttachmentTarget(null);
    setPendingPastes([]);
  }, [hostSessionId]);

  useEffect(() => {
    setPendingCreatedSelection(current =>
      reconcilePendingCreatedSelection(current, snapshot),
    );
  }, [snapshot]);

  useEffect(() => {
    const pending = pendingFocus.current;
    if (pending) {
      const previousStillPresent =
        snapshot.tabs.some(item => item.tab_id === pending.previousId) ||
        pendingCreatedSelection?.tab.tab_id === pending.previousId;
      const focusedServerWorkspace =
        snapshot.workspaces.find(item => item.focused) || workspace;
      const serverTabs = snapshot.tabs.filter(
        item => item.workspace_id === focusedServerWorkspace?.workspace_id,
      );
      const nextTab =
        serverTabs.find(item => item.focused) ||
        serverTabs.find(
          item => item.tab_id === focusedServerWorkspace?.active_tab_id,
        ) ||
        serverTabs[0];
      if (previousStillPresent) return;
      if (focusedServerWorkspace)
        setWorkspaceId(focusedServerWorkspace.workspace_id);
      setTabId(nextTab?.tab_id || '');
      pendingFocus.current = null;
      return;
    }
    if (workspace && workspace.workspace_id !== workspaceId)
      setWorkspaceId(workspace.workspace_id);
    if (selectedTab && selectedTab.tab_id !== tabId)
      setTabId(selectedTab.tab_id);
  }, [
    pendingCreatedSelection,
    selectedTab,
    snapshot.tabs,
    snapshot.workspaces,
    tabId,
    workspace,
    workspaceId,
  ]);

  // Follow server focus while hidden or before a usable local selection exists.
  // Once visible, keep the selected terminal stable while startup focus events settle.
  useEffect(() => {
    if (!followServerFocus || !serverWorkspaceId) return;
    if (!serverTabId) {
      if (pendingCreatedPaneId) return;
      pendingPaneFocus.current = null;
      setWorkspaceId(serverWorkspaceId);
      setTabId('');
      return;
    }
    if (
      !serverFocusMatchesPendingPane(
        serverPaneId,
        pendingCreatedPaneId || pendingPaneFocus.current,
      )
    )
      return;
    setWorkspaceId(serverWorkspaceId);
    setTabId(serverTabId);
  }, [
    followServerFocus,
    pendingCreatedPaneId,
    serverPaneId,
    serverTabId,
    serverWorkspaceId,
  ]);

  // Preserve an explicit terminal choice until Herdr confirms the same pane.
  useEffect(() => {
    if (!visible) {
      pendingPaneFocus.current = null;
      lastActivePaneId.current = null;
      return;
    }
    const activeSession = terminalState.sessions.find(
      item => item.terminalId === terminalState.activeTerminalId,
    );
    const activeSessionPane = snapshot.panes.find(
      item => item.pane_id === activeSession?.paneId,
    );
    if (
      !activeSessionPane ||
      activeSessionPane.pane_id === lastActivePaneId.current
    )
      return;
    lastActivePaneId.current = activeSessionPane.pane_id;
    pendingPaneFocus.current = activeSessionPane.pane_id;
    setWorkspaceId(activeSessionPane.workspace_id);
    setTabId(activeSessionPane.tab_id);
  }, [
    snapshot.panes,
    terminalState.activeTerminalId,
    terminalState.sessions,
    visible,
  ]);

  const activateServerPane = useEffectEvent((paneId: string) => {
    const pane = snapshot.panes.find(item => item.pane_id === paneId);
    if (pane) onActivateTerminal(pane);
  });

  // Keep a hidden or uninitialized terminal aligned with the server-focused pane.
  useEffect(() => {
    if (!followServerFocus || !serverPaneId) return;
    if (
      !serverFocusMatchesPendingPane(
        serverPaneId,
        pendingCreatedPaneId || pendingPaneFocus.current,
      )
    )
      return;
    pendingPaneFocus.current = null;
    activateServerPane(serverPaneId);
  }, [followServerFocus, pendingCreatedPaneId, serverPaneId]);

  const run = async (action: () => unknown): Promise<boolean> => {
    try {
      return await runWithInFlightGuard(mutationInFlight, async () => {
        setBusy(true);
        try {
          await action();
        } finally {
          setBusy(false);
        }
      });
    } catch (error) {
      showHerdrError(error);
      return false;
    }
  };

  const chooseTab = (item: TabInfo) => {
    const nextPanes = selectableResources.panes.filter(
      pane => pane.tab_id === item.tab_id,
    );
    const nextPane = nextPanes.find(pane => pane.focused) || nextPanes[0];
    if (nextPane) terminalTabSelectionStarted(nextPane.terminal_id);
    setWorkspaceId(item.workspace_id);
    setTabId(item.tab_id);
    if (nextPane) onActivateTerminal(nextPane);
    if (!client) return;
    reportBackgroundFailure(
      (async () => {
        if (item.workspace_id !== workspace?.workspace_id) {
          await client.native.requestHerdrApi({
            method: 'workspace.focus',
            params: { workspace_id: item.workspace_id },
          });
        }
        await client.native.requestHerdrApi({
          method: 'tab.focus',
          params: { tab_id: item.tab_id },
        });
      })().catch(showHerdrError),
      'session-tab-focus',
    );
  };

  const chooseVisibleTab = (item: TerminalTab) => {
    if (item.herdrTab) chooseTab(item.herdrTab);
    else {
      terminalTabSelectionStarted(item.id);
      onSelectSshShell(item.id);
    }
  };

  const tabNavigationContextRef = useRef({
    tabs: visibleTabs,
    selectedId: selectedVisibleTabId,
  });
  tabNavigationContextRef.current = {
    tabs: visibleTabs,
    selectedId: selectedVisibleTabId,
  };
  const chooseTabRef = useRef(chooseVisibleTab);
  chooseTabRef.current = chooseVisibleTab;

  const handleVolumeKey = (key: TerminalVolumeKey) => {
    if (!visible) return;
    const configured =
      key === 'up'
        ? terminalPreferences.volumeUpAction
        : terminalPreferences.volumeDownAction;
    const action = resolveTerminalVolumeKeyAction(configured, key);
    if (action?.type !== 'terminal-tab') return;
    const context = tabNavigationContextRef.current;
    const currentIndex = context.tabs.findIndex(
      item => item.id === context.selectedId,
    );
    const targetTab = context.tabs[currentIndex + action.direction];
    if (targetTab) chooseTabRef.current(targetTab);
  };
  const volumeKeyHandlerRef = useRef(handleVolumeKey);
  volumeKeyHandlerRef.current = handleVolumeKey;

  useEffect(() => {
    const subscription = addTerminalVolumeKeyListener(key => volumeKeyHandlerRef.current(key));
    return () => subscription.remove();
  }, []);

  const choosePane = (pane: PaneInfo) => {
    terminalTabSelectionStarted(pane.terminal_id);
    onActivateTerminal(pane);
    if (!client) return;
    reportBackgroundFailure(
      client.native.requestHerdrApi({
          method: 'pane.focus',
          params: { pane_id: pane.pane_id },
        }).catch(showHerdrError),
      'session-pane-focus',
    );
  };

  const create = async () => {
    if (!client || editor.mode === null) return;
    if (mutationInFlight.current) return;
    let succeeded = true;
    if (editorMode === 'ssh-tab') {
      succeeded = await run(() => onOpenSshShell(name));
    } else if (editor.mode === 'rename-ssh-tab') {
      succeeded = await run(() =>
        onRenameSshShell(editor.terminalId, name.trim() || t('terminal.sshShell')),
      );
    } else if (editorMode === 'rename-tab' && selectedTab) {
      succeeded = await run(() =>
        client.native.requestHerdrApi({
          method: 'tab.rename',
          params: { tab_id: selectedTab.tab_id, label: name },
        }),
      );
    } else if (editor.mode === 'rename-pane') {
      succeeded = await run(() =>
        client.native.requestHerdrApi({
          method: 'pane.rename',
          params: { pane_id: editor.paneId, label: name.trim() || null },
        }),
      );
    } else if (workspace) {
      pendingFocus.current = null;
      succeeded = await run(async () => {
        const created = await withAppPerformanceTrace('Whip Herdr tab create RPC', () => client.native.requestHerdrApi({
          method: 'tab.create',
          params: {
            workspace_id: workspace.workspace_id,
            label: name.trim() || null,
            focus: true,
          },
        }));
        if (created.type !== 'tab_created') {
          throw new Error(`Unexpected tab.create result: ${created.type}`);
        }
        setPendingCreatedSelection(created);
        pendingPaneFocus.current = created.root_pane.pane_id;
        activateCreatedTabLocally(created, {
          select: (selectedWorkspaceId, createdTabId) => {
            setWorkspaceId(selectedWorkspaceId);
            setTabId(createdTabId);
          },
          terminalSelectionStarted: terminalTabSelectionStarted,
          activateTerminal: onActivateTerminal,
        });
      });
    }
    if (!succeeded) pendingFocus.current = null;
    dispatchEditor({ type: 'closed' });
  };

  const openRenameTab = (item: TabInfo | undefined = selectedTab) => {
    if (!item) return;
    if (item.tab_id !== selectedTab?.tab_id) chooseTab(item);
    dispatchEditor({ type: 'opened', target: { mode: 'rename-tab' }, name: item.label });
  };

  const openRenameSshTab = (item: TerminalTab) => {
    chooseVisibleTab(item);
    dispatchEditor({ type: 'opened', target: { mode: 'rename-ssh-tab', terminalId: item.id }, name: item.label });
  };

  const closeTab = async (item: TabInfo | undefined = selectedTab) => {
    if (!client) return;
    if (!item) return;
    // Herdr focuses a surviving tab after closing the current one.
    pendingPaneFocus.current = null;
    pendingFocus.current = { previousId: item.tab_id };
    if (
      !(await run(() =>
        client.native.requestHerdrApi({
          method: 'tab.close',
          params: { tab_id: item.tab_id },
        }),
      ))
    ) {
      pendingFocus.current = null;
    } else if (pendingCreatedSelection?.tab.tab_id === item.tab_id) {
      setPendingCreatedSelection(null);
    }
  };

  const openRenamePane = (pane: PaneInfo) => {
    if (pane.pane_id !== selectedPane?.pane_id) choosePane(pane);
    dispatchEditor({ type: 'opened', target: { mode: 'rename-pane', paneId: pane.pane_id }, name: pane.label || '' });
  };

  const closePane = async (pane: PaneInfo) => {
    if (!client) return;
    if (editor.mode === 'rename-pane' && editor.paneId === pane.pane_id) {
      dispatchEditor({ type: 'closed' });
    }
    await run(() =>
      client.native.requestHerdrApi({
        method: 'pane.close',
        params: { pane_id: pane.pane_id },
      }),
    );
  };

  const closeEditor = () => {
    dispatchEditor({ type: 'closed' });
  };

  const openFileManager = () => {
    if (activeTerminalSession) onOpenFiles(activeTerminalSession.terminalId);
  };

  const openAttachments = (blurTarget?: RefObject<ViewInstance | null>) => {
    if (activeTarget?.session.status !== 'connected') return;
    setAttachmentTarget(activeTarget);
    setAttachmentBlurTarget(blurTarget);
    setAttachmentsOpen(true);
  };

  const beginAttachmentUpload = (target: TerminalRenderTarget, filename: string | undefined, cancel: () => void) => {
    const toComposer = composerStore.inputMode.snapshot().mode === 'compose';
    const id = composerStore.beginImagePaste(target.key, cancel, filename);
    return {
      onProgress: (progress: RuntimeTransferProgress) => composerStore.updateUploadProgress(target.key, id, progress),
      finish: (attachment?: UploadedAttachment) => {
        if (toComposer || !composerStore.snapshot(target.key).imagePastes.has(id)) {
          composerStore.finishImagePaste(target.key, id, attachment);
          return;
        }
        composerStore.finishImagePaste(target.key, id);
        if (!attachment) return;
        const request = {
          id: ++pasteSequence.current, hostSessionId: target.hostSessionId,
          terminalId: target.session.terminalId, text: `${attachment.remotePath} `,
        };
        attachment.dispose();
        setPendingPastes(current => [...current, request]);
      },
    };
  };

  const pendingDraftMoveRef = useRef<{ fromKey: string; text: string; composeExpanded: boolean } | null>(null);
  const startFreshShell = useCallback((endedTarget: TerminalRenderTarget) => {
    const draft = composerStore.snapshot(endedTarget.key);
    if (draft.text.length > 0) {
      pendingDraftMoveRef.current = {
        fromKey: endedTarget.key,
        text: draft.text,
        composeExpanded: draft.composeExpanded,
      };
    }
    onOpenSshShell(endedTarget.session.title);
  }, [composerStore, onOpenSshShell]);

  useEffect(() => {
    const pending = pendingDraftMoveRef.current;
    if (!pending || !activeTarget || activeTarget.key === pending.fromKey || activeTarget.session.kind !== 'ssh') return;
    pendingDraftMoveRef.current = null;
    composerStore.setText(pending.fromKey, '');
    composerStore.restore(activeTarget.key, {
      text: pending.text,
      composeExpanded: pending.composeExpanded,
    });
  }, [activeTarget, composerStore]);

  const SidebarIcon = sidebar?.width ? PanelLeftClose : PanelLeft;
  const sidebarControl = sidebar && (
    <Button
      accessibilityLabel={t(sidebar.width ? 'session.hideSpaces' : 'session.showSpaces')}
      accessibilityState={{ expanded: sidebar.width > 0 }}
      accessibilityHint={sidebar.needsAttention ? t('session.paneNeedsYou') : undefined}
      className={TERMINAL_ICON_CONTROL_CLASS}
      hitSlop={TERMINAL_CONTROL_HIT_SLOP}
      size="icon"
      variant="secondary"
      onPress={hapticPress(sidebar.toggle)}
    >
      <SidebarIcon size={18} color={colors.text} />
      {sidebar.needsAttention && (
        <View className="absolute right-1.5 top-1 size-2 rounded-full" style={{ backgroundColor: colors.error }} />
      )}
    </Button>
  );

  return (
    <SessionExitGesture
      enabled={visible && attentionVisible && appActive && !browserUrl &&
        !shellMenuOpen && !attachmentsOpen && !linksOpen && editorMode === null && !appAlert}
      onExit={onExit}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      pointerEvents={visible ? 'auto' : 'none'}
      style={
        !visible && terminalPreferences.fullscreen && safeAreaInsets.top > 0
          ? { bottom: -safeAreaInsets.top }
          : undefined
      }
      className={cn(
        'flex-1 bg-terminal-canvas',
        terminalThemeClass(scheme),
        !visible && 'absolute inset-0 opacity-0',
      )}
    >
      <TerminalBackground uri={terminalPreferences.backgroundImageUri} dimming={terminalPreferences.backgroundDimming} />
      <Modal
        visible={visible && shellMenuOpen}
        transparent
        animationType="fade"
        onRequestClose={closeShellMenu}
      >
        <View className="flex-1 justify-center bg-black/50 px-5">
          <Pressable className="absolute inset-0" accessibilityLabel={t('common.close')} onPress={closeShellMenu} />
          <View className="max-h-[75%] rounded-3xl bg-background p-4">
            <View className="mb-2 flex-row items-center justify-between">
              <Text className="flex-1 text-lg font-semibold">{t('session.shells')}</Text>
              <Button variant="ghost" accessibilityLabel={t('session.backToHerd')}
                onPress={hapticPress(() => { closeShellMenu(); onExit(); })}>
                <Text>{t('session.backToHerd')}</Text>
              </Button>
              <Button variant="ghost" accessibilityLabel={t('common.close')} onPress={closeShellMenu}>
                <X size={18} color={colors.text} />
              </Button>
            </View>
            <TerminalTabRail
              tabs={visibleTabs}
              selectedTabId={selectedVisibleTabId}
              readOnly={!client}
              busy={busy}
              onSelect={item => { closeShellMenu(); chooseVisibleTab(item); }}
              onNew={() => {
                closeShellMenu();
                dispatchEditor({ type: 'opened', target: { mode: sshTabsVisible ? 'ssh-tab' : 'tab' } });
              }}
              onRenameTab={item => { closeShellMenu(); openRenameTab(item); }}
              onRenameSshTab={item => { closeShellMenu(); openRenameSshTab(item); }}
              onCloseTab={item => { closeShellMenu(); return closeTab(item); }}
              onCloseTerminal={id => { closeShellMenu(); onCloseTerminal(id); }}
            />
            {!sshTabsVisible && selectedTab && panes.length > 1 && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerClassName="items-center px-1.5 gap-[5px]"
              >
                {panes.map(pane => {
                  const active = pane.terminal_id === selectedPane?.terminal_id;
                  const label =
                    pane.label || pane.display_agent || pane.agent || 'shell';
                  return (
                    <View
                      key={pane.pane_id}
                      className="h-11 max-w-[174px] flex-row items-center overflow-hidden rounded-full border"
                      style={sessionTabGlassStyle(active, colors)}
                    >
                      <Button
                        accessibilityLabel={t('session.openPane', {
                          pane: label,
                        })}
                        className="h-11 min-w-0 flex-shrink justify-start gap-1.5 rounded-none px-2 py-0"
                        variant="ghost"
                        onPress={hapticPress(() => { closeShellMenu(); choosePane(pane); })}
                        onLongPress={client ? hapticPress(() => { closeShellMenu(); openRenamePane(pane); }) : undefined}
                      >
                        <View
                          className="size-[5px] rounded-full"
                          style={{
                            backgroundColor: statusColor(
                              pane.agent_status,
                              colors,
                            ),
                          }}
                        />
                        <Text
                          numberOfLines={1}
                          className={cn(
                            'max-w-[112px] pb-0.5 text-[11px] font-semibold leading-[18px] text-muted-foreground',
                            active && 'text-primary-foreground',
                          )}
                        >
                          {label}
                        </Text>
                      </Button>
                      <Button
                        accessibilityLabel={t('session.closePane', {
                          pane: label,
                        })}
                        className="size-11 rounded-none px-0"
                        disabled={!client || busy}
                        variant="ghost"
                        onPress={hapticPress(() => closePane(pane))}
                      >
                        <X
                          size={13}
                          color={active ? colors.onPrimary : colors.textSecondary}
                        />
                      </Button>
                    </View>
                  );
                })}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <ResourceEditorSheet
        busy={busy}
        context={editorContext}
        icon={SquareTerminal}
        onClose={closeEditor}
        onSave={create}
        title={editorTitle}
        visible={editorMode !== null}
      >
        <ResourceEditorField
          label={
            editorMode === 'rename-pane' ? t('pane.label') : t('herd.tabName')
          }
        >
          <Input
            accessibilityLabel={
              editorMode === 'rename-pane'
                ? t('pane.label')
                : t('herd.tabName')
            }
            autoFocus
            autoCorrect={false}
            editable={!busy}
            returnKeyType="done"
            selectTextOnFocus={editorMode?.startsWith('rename')}
            value={name}
            onChangeText={value => dispatchEditor({ type: 'name-changed', name: value })}
            onSubmitEditing={() => {
              reportBackgroundFailure(create(), 'session-resource-create');
            }}
            placeholder={
              editorMode === 'ssh-tab'
                ? t('terminal.sshShell')
                : editorMode === 'tab'
                ? t('herd.tabNamePlaceholder')
                : t('herd.labelOptional')
            }
            placeholderTextColor={colors.textTertiary}
          />
        </ResourceEditorField>
      </ResourceEditorSheet>

      <View
        className="relative flex-1 overflow-hidden bg-transparent"
        onTouchStart={() => registerInteraction()}
      >
        <View pointerEvents="box-none" className="absolute inset-0">
          <TerminalScreen
            sidebarWidth={sidebar?.width}
            sidebarControl={activeTarget && sidebarControl}
            activeTarget={activeTarget}
            reopen={reopen}
            hostReady={hostReady}
            onStartFreshShell={startFreshShell}
            targets={terminalTargets}
            compact
            onOpenShells={() => setShellMenuOpen(true)}
            sessionControls={browserRuntimeIdRef.current && (
              <OpenBrowserButton
                disabled={!client}
                runtimeId={browserRuntimeIdRef.current}
                paneId={activePane?.pane_id}
              />
            )}
            latencyMs={latencyMs}
            latencyWarningActive={latencyWarningActive}
            visible={visible && (Boolean(activeTarget) || !client)}
            retainCanvas={retainCanvas}
            deferPrewarm={deferRefresh}
            preferences={terminalPreferences}
            onXrFontSizeChange={onXrFontSizeChange}
            onXrExit={shellForeground ? onExit : undefined}
            controlUsage={terminalControlUsage}
            historyEntries={terminalHistory}
            composerStore={composerStore}
            composerDraftRequest={composerDraftRequest}
            onComposerDraftConsumed={onComposerDraftConsumed}
            linkScanRequest={linkScanRequest}
            pasteRequest={pendingPastes.find(request => request.hostSessionId === hostSessionId &&
              request.terminalId === activeTerminalSession?.terminalId)}
            onPasteConsumed={consumePaste}
            onRequestAttachment={viaGateway ? requireDirectFiles : openAttachments}
            onRequestFiles={viaGateway ? requireDirectFiles : openFileManager}
            onImagePasteBlocked={viaGateway ? requireDirectFiles : undefined}
            onRequestGithub={!viaGateway && github.repository ? () => {
              if (github.repository) {
                Linking.openURL(github.repository.url).catch(error => {
                  showAppAlert(t('terminal.linkOpenFailed'), error);
                });
              }
            } : undefined}
            onRequestLinks={scanTerminalLinks}
            composerAgent={activePane?.agent}
            onOpenLink={handleOpenWebLink}
            onLinksScanned={links => {
              setTerminalLinks(links);
              setLinksBusy(false);
            }}
            onControlUse={onTerminalControlUse}
            onHistoryEntry={onTerminalHistoryEntry}
            onInteraction={registerInteraction}
            onFontSizeChange={(target, fontSize) => {
              onTerminalFontSizeChange(
                target.hostSessionId,
                target.session.terminalId,
                fontSize,
              );
            }}
            onClose={() => {
              if (activeTerminalSession)
                onCloseTerminal(activeTerminalSession.terminalId);
            }}
            onStatus={(target, status, error, reconnectAttempt) => {
              onTerminalStatus(
                target.hostSessionId,
                target.session.terminalId,
                status,
                error,
                reconnectAttempt,
              );
            }}
          />
        </View>
        {!activeTarget && !snapshot.server.running && (
          <View className="flex-1 items-center justify-center p-[30px]">
            <Text className="font-black text-terminal-text">
              {t('session.serverUnavailable')}
            </Text>
            <Text className="mt-2 text-center text-terminal-muted">
              {t('session.serverUnavailableCopy')}
            </Text>
            <Button
              className="mt-5 rounded-full px-5"
              variant="secondary"
              onPress={hapticPress(onExit)}
            >
              <Text>{t('session.backToHerd')}</Text>
            </Button>
          </View>
        )}
        {!activeTarget && snapshot.server.running && !selectedTab && (
          <View className="flex-1 items-center justify-center p-[30px]">
            <Text className="font-black text-terminal-text">
              {workspace
                ? t('session.emptyWorkspace')
                : t('session.noWorkspaces')}
            </Text>
            <Text className="mt-2 text-center text-terminal-muted">
              {workspace
                ? t('session.createTab')
                : t('session.createWorkspace')}
            </Text>
          </View>
        )}
        {!activeTarget &&
          snapshot.server.running &&
          selectedTab &&
          panes.length === 0 && (
            <View className="flex-1 items-center justify-center p-[30px]">
              <Text className="font-black text-terminal-text">
                {t('session.emptyTab')}
              </Text>
              <Text className="mt-2 text-center text-terminal-muted">
                {t('session.emptyTabCopy')}
              </Text>
            </View>
          )}
        {/* Without a terminal the control strip is hidden, but Spaces must still be reachable. */}
        {!activeTarget && sidebarControl && (
          <View className="absolute left-[5px]" style={{ bottom: safeAreaInsets.bottom + 7 }}>
            {sidebarControl}
          </View>
        )}
        {clientRuntime && attachmentTarget && <AttachmentPasteSheet
          key={JSON.stringify([hostSessionId, clientRuntime.runtimeId, clientRuntime.runtimeIncarnation])}
          runtime={clientRuntime}
          visible={attachmentsOpen}
          blurTarget={attachmentBlurTarget}
          onClose={() => setAttachmentsOpen(false)}
          onUploadStart={(filename, cancel) => beginAttachmentUpload(attachmentTarget, filename, cancel)}
        />}
        <Modal
          {...appGlassModalPresentation(appGlassEnabled, Platform.OS)}
          animationType="slide"
          onRequestClose={browserUrl ? leaveBrowser : dismissLinks}
          statusBarTranslucent
          visible={linksOpen}
        >
          <EdgeBackGesture
            style={{ flex: 1 }}
            enabled={visible && attentionVisible && appActive && linksOpen}
            preferWebHistory
            onBack={browserUrl ? backFromBrowser : dismissLinks}
          >
          <GlassSurface
            {...APP_FROSTED_GLASS_SURFACE_PROPS}
            className="flex-1"
            fallbackClassName="bg-background"
            style={{
              paddingTop: safeAreaInsets.top,
              paddingBottom: safeAreaInsets.bottom,
            }}
          >
            {browserUrl ? (
              <>
                <View className={cn('h-12 flex-row items-center border-b border-border', appGlassBackgroundClassName(appGlassEnabled))}>
                  <Button
                    accessibilityLabel={t('terminal.browserBack')}
                    className="h-12 w-12 rounded-none px-0"
                    variant="ghost"
                    onPress={backFromBrowser}
                  >
                    <ChevronLeft size={21} color={colors.text} />
                  </Button>
                  <View className="min-w-0 flex-1 px-1">
                    <Text
                      numberOfLines={1}
                      className="text-[11px] font-semibold text-foreground"
                    >
                      {terminalWebLinkTarget(browserDisplayUrl).hostname}
                    </Text>
                    <Text
                      numberOfLines={1}
                      className="font-mono text-[8px] text-muted-foreground"
                    >
                      {browserDisplayUrl}
                    </Text>
                  </View>
                  <Button
                    accessibilityLabel="Open in browser ↗"
                    variant="ghost"
                    onPress={() => reportBackgroundFailure(Linking.openURL(browserDisplayUrl), 'browser-external')}
                  >
                    <Text>Open in browser ↗</Text>
                  </Button>
                  <Button
                    accessibilityLabel={t('terminal.closeBrowser')}
                    className="h-12 w-12 rounded-none px-0"
                    variant="ghost"
                    onPress={dismissLinks}
                  >
                    <X size={19} color={colors.text} />
                  </Button>
                </View>
                <View className="relative flex-1 bg-white">
                  <WebView
                    ref={value => {
                      browserWebView.current = value;
                    }}
                    source={{ uri: browserUrl }}
                    incognito
                    cacheEnabled={false}
                    allowsBackForwardNavigationGestures
                    javaScriptEnabled
                    onLoadStart={() => setBrowserLoading(true)}
                    onLoadEnd={() => setBrowserLoading(false)}
                    onNavigationStateChange={state =>
                      setBrowserCanGoBack(state.canGoBack)
                    }
                    style={BROWSER_WEBVIEW_STYLE}
                  />
                  {browserLoading && (
                    <View
                      pointerEvents="none"
                      className="absolute inset-x-0 top-0 items-center py-2"
                    >
                      <ActivityIndicator color={colors.primary} />
                    </View>
                  )}
                </View>
              </>
            ) : (
              <>
                <View className="h-14 flex-row items-center border-b border-border px-4">
                  <View className="min-w-0 flex-1">
                    <Text className="text-[17px] font-bold text-foreground">
                      {t('terminal.linksTitle')}
                    </Text>
                    <Text className="text-[8px] uppercase tracking-[1px] text-muted-foreground">
                      {t('terminal.linksLatestFirst')}
                    </Text>
                  </View>
                  <Button
                    accessibilityLabel={t('terminal.closeLinks')}
                    className="size-11 rounded-full px-0"
                    variant="ghost"
                    onPress={dismissLinks}
                  >
                    <X size={19} color={colors.text} />
                  </Button>
                </View>
                {clientRuntime && (
                  <View className="border-b border-border px-4 py-3">
                    <BrowserTunnelingSetting runtimeId={clientRuntime.runtimeId} />
                  </View>
                )}
                {client && supportsBrowserControl() && (
                  <View className="border-b border-border px-4 py-3">
                    <Button
                      accessibilityLabel={t('terminal.openBrowser')}
                      variant="secondary"
                      onPress={() => {
                        try {
                          openNativeBrowser();
                        } catch (reason) {
                          setLinksError(reason instanceof Error ? reason.message : 'Could not open browser.');
                        }
                      }}
                    >
                      <Text>{t('terminal.openBrowser')}</Text>
                    </Button>
                  </View>
                )}
                {linksBusy ? (
                  <View className="flex-1 items-center justify-center gap-3 p-8">
                    <ActivityIndicator color={colors.primary} />
                    <Text className="text-[12px] text-muted-foreground">
                      {t('terminal.scanningLinks')}
                    </Text>
                  </View>
                ) : linksError ? (
                  <View className="flex-1 items-center justify-center p-8">
                    <Text className="text-center text-[13px] font-semibold text-destructive">
                      {t('terminal.linkOpenFailed')}
                    </Text>
                    <Text className="mt-2 text-center text-[9px] text-muted-foreground">
                      {linksError}
                    </Text>
                  </View>
                ) : terminalLinks.length ? (
                  <ScrollView
                    className="flex-1"
                    contentContainerClassName="px-4 py-2"
                  >
                    {terminalLinks.map((link, index) => {
                      const target = terminalWebLinkTarget(link);
                      return (
                        <Button
                          key={`${link}-${index}`}
                          className="h-auto min-h-[66px] flex-row justify-start gap-3 rounded-none border-b border-border px-0 py-3"
                          variant="ghost"
                          onPress={() => handleOpenWebLink(link)}
                        >
                          <View className="size-9 items-center justify-center rounded-full bg-muted">
                            <Globe2 size={17} color={colors.text} />
                          </View>
                          <View className="min-w-0 flex-1 items-start">
                            <View className="flex-row items-center gap-2">
                              <Text
                                numberOfLines={1}
                                className="max-w-[220px] text-[12px] font-bold text-foreground"
                              >
                                {target.hostname}
                              </Text>
                            </View>
                            <Text
                              numberOfLines={2}
                              className="mt-1 text-left font-mono text-[9px] leading-[13px] text-muted-foreground"
                            >
                              {link}
                            </Text>
                          </View>
                        </Button>
                      );
                    })}
                  </ScrollView>
                ) : (
                  <View className="flex-1 items-center justify-center p-8">
                    <Globe2 size={28} color={colors.textSecondary} />
                    <Text className="mt-3 text-[14px] font-semibold text-foreground">
                      {t('terminal.noLinks')}
                    </Text>
                    <Text className="mt-1 text-center text-[11px] text-muted-foreground">
                      {t('terminal.noLinksCopy')}
                    </Text>
                  </View>
                )}
              </>
            )}
          </GlassSurface>
          </EdgeBackGesture>
        </Modal>
      </View>
      <AppAlertPopup
        message={appAlert?.message}
        title={appAlert?.title || ''}
        visible={appAlert !== null}
        onClose={() => setAppAlert(null)}
      />
    </SessionExitGesture>
  );
}
