import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import BookOpen from 'lucide-react-native/icons/book-open';
import Copy from 'lucide-react-native/icons/copy';
import Globe2 from 'lucide-react-native/icons/globe';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import History from 'lucide-react-native/icons/rotate-ccw-clock';
import Layers3 from 'lucide-react-native/icons/layers';
import Play from 'lucide-react-native/icons/play';
import Plus from 'lucide-react-native/icons/plus';
import Pin from 'lucide-react-native/icons/pin';
import Search from 'lucide-react-native/icons/search';
import SettingsIcon from 'lucide-react-native/icons/settings';
import Sparkles from 'lucide-react-native/icons/sparkles';
import SquareTerminal from 'lucide-react-native/icons/square-terminal';
import TerminalIcon from 'lucide-react-native/icons/terminal';
import X from 'lucide-react-native/icons/x';
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  TextInput,
  View,
  type FlatListInstance,
  type ListRenderItemInfo,
  type TextInputInstance,
} from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import { type HerdHostQueue, type HerdQueueAgent } from '@/src/herdQueue';
import {
  LATENCY_HISTORY_WINDOW_MS,
  LATENCY_OUTAGE_GAP_MS,
  type LatencySample,
  type LiveHostTelemetryState,
} from '@/src/hooks/useLiveHostTelemetry';
import {
  HIGH_LATENCY_RECOVERY_MS,
  HIGH_LATENCY_TRIGGER_MS,
} from '@/src/lib/latencyWarning';
import { useTranscriptTitle } from '@/src/hooks/useTranscriptTitle';
import { useCachedRemoteGitState } from '@/src/hooks/useCachedRemoteGitState';
import type { HerdrClient } from '@/src/services/HerdrClient';
import { useCommittedCallbacks } from '@/src/hooks/useCommittedCallbacks';
import { ANIMATION_VIEWABILITY_CONFIG, useViewableKeys } from '@/src/hooks/useViewableKeys';
import { AnimationVisibilityProvider } from '@/src/lib/animationVisibility';
import {
  HERD_TAB_ACTION_WIDTH,
  herdTabSwipeOffset,
  shouldClaimHerdTabSwipe,
  shouldRevealHerdTabAction,
} from '@/src/lib/herdTabSwipeActions';
import { chatAgentForPane, paneDisplayStatus } from '@/src/lib/agentChatSession';
import { DEFAULT_SPRING_CONFIG } from '@/src/lib/motion';
import { runWithInFlightGuard } from '@/src/lib/inFlightSubmission';
import { terminalFontFamily } from '@/src/lib/terminalFonts';
import { cn } from '@/src/lib/utils';
import { APP_FROSTED_GLASS_SURFACE_PROPS, appGlassBackgroundClassName } from '@/src/lib/appGlass';
import { colorWithAlpha, radii, sessionTabStatusColor, statusColor, useTheme } from '@/src/theme';
import type { AgentInfo, HostProfile, WorkspaceInfo } from '@/src/types';
import type { TabLaunchIntent } from '@/src/lib/herdrCreationFlows';
import { reportBackgroundFailure } from '../services/backgroundOperations';
import { herdDirectories, herdStatus } from '../lib/herdDirectories';
import { MachineIcon } from './MachineIcon';
import { hapticPress } from './app-ui';
import { AgentActionsPopup } from './AgentActionsPopup';
import { AgentTypeIcon } from './AgentTypeIcon';
import { AppAlertPopup, type AppAlertContent } from './AppAlertPopup';
import { ConfirmationPopup } from './ConfirmationPopup';
import { GlassSurface, useAppGlassEnabled } from './GlassSurface';
import {
  ResourceEditorField,
  ResourceEditorSheet,
} from './ResourceEditorSheet';
import { Button } from './ui/button';
import { Icon } from './ui/icon';
import { Input } from './ui/input';
import { Text } from './ui/text';
import type { AgentControlView } from 'react-native-saddle-ssh';
import type { RuntimeHerdrSetup } from 'react-native-saddle-ssh';
import type { HerdrInstallProgress } from '../hooks/useHerdrInstallation';
import { HerdHostSetup } from './HerdHostSetup';
import { RailAction, RailItemButton } from './RailItemButton';

const HERD_AGENT_LABEL_SEPARATOR = ' · ';
const SEARCH_BAR_SLOT_HEIGHT = 60;

type GroupPos = 'only' | 'first' | 'middle' | 'last';

type FeedItem =
  | { kind: 'directory'; key: string; host: string; title: string; path: string; count: number; blocked: number; done: number; expanded: boolean }
  | { kind: 'section-header'; key: string; title: string; count: number }
  | {
      kind: 'host-header';
      key: string;
      queue: HerdHostQueue;
    }
  | {
      kind: 'agent';
      key: string;
      item: HerdQueueAgent;
      position: GroupPos;
    }
  | {
      kind: 'offline-host';
      key: string;
      host: HostProfile;
      connecting: boolean;
      position: GroupPos;
    };

interface Props {
  getClient?: (hostId: string) => HerdrClient | undefined;
  onSetAgentPinned?: (hostId: string, terminalId: string, pinned: boolean) => Promise<void>;
  onMarkAgentUnread?: (hostId: string, terminalId: string) => Promise<void>;
  onRestartAgent?: (hostId: string, terminalId: string) => Promise<void>;
  onCopyAgent?: (
    hostId: string,
    terminalId: string,
    label?: string,
  ) => Promise<void>;
  queues: HerdHostQueue[];
  agents: HerdQueueAgent[];
  agentCommand: string;
  commandHistory: readonly string[];
  onCreateWorkspace: (
    hostId: string,
    name: string,
    cwd: string,
  ) => Promise<WorkspaceInfo>;
  onRenameWorkspace: (
    hostId: string,
    workspaceId: string,
    name: string,
  ) => Promise<void>;
  onCloseWorkspace: (hostId: string, workspaceId: string) => Promise<void>;
  onCloseTab: (hostId: string, tabId: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenTerminal: (hostId: string, agent: AgentInfo) => void;
  onOpenFiles: (hostId: string, agent: AgentInfo) => void;
  onLaunchTab: (
    hostId: string,
    workspaceId: string,
    tabName: string,
    launch: TabLaunchIntent,
  ) => Promise<void>;
  onOpenSpace: (hostId: string, workspaceId: string) => Promise<void>;
  onStartServer: (hostId: string) => Promise<void>;
  onCheckHerdr: (hostId: string) => Promise<RuntimeHerdrSetup>;
  onInstallHerdr: (hostId: string) => Promise<void>;
  onOpenHerdrInstallation: (hostId: string) => void;
  herdrInstallations: Readonly<Record<string, HerdrInstallProgress>>;
  onOpenSshShell: (hostId: string) => void;
  savedHosts?: readonly HostProfile[];
  connectingHostIds?: ReadonlySet<string>;
  telemetry?: LiveHostTelemetryState;
  onConnectSavedHost?: (host: HostProfile) => void;
  onEditHost?: (host: HostProfile) => void;
  onOpenBrowser?: () => void;
  onOpenSettings?: () => void;
}

export function HerdScreen(props: Props) {
  return <HerdScreenContent {...useCommittedCallbacks(props)} />;
}

const HerdScreenContent = memo(function HerdContent({
  getClient,
  onSetAgentPinned,
  onMarkAgentUnread,
  onRestartAgent,
  onCopyAgent,
  queues,
  agents,
  agentCommand,
  commandHistory,
  onCreateWorkspace,
  onRenameWorkspace,
  onCloseWorkspace,
  onCloseTab,
  onRefresh,
  onOpenTerminal,
  onOpenFiles,
  onLaunchTab,
  onOpenSpace,
  onStartServer,
  onCheckHerdr,
  onInstallHerdr,
  onOpenHerdrInstallation,
  herdrInstallations,
  onOpenSshShell,
  savedHosts = [],
  connectingHostIds,
  telemetry,
  onConnectSavedHost,
  onEditHost,
  onOpenBrowser,
  onOpenSettings,
}: Props) {
  const { colors } = useTheme();
  const appGlassEnabled = useAppGlassEnabled();
  const { t } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  const singleQueue = queues.length === 1 ? queues[0] : undefined;
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const toggleGroup = useCallback((key: string) => {
    setCollapsedGroups(current => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const [activeSection, setActiveSection] = useState<string>('all');
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const flatListRef = useRef<FlatListInstance | null>(null);
  const [listViewportHeight, setListViewportHeight] = useState(0);
  const contentHeightRef = useRef(0);
  const hasInitializedSearchFoldRef = useRef(false);
  const searchFocusedRef = useRef(false);
  const scrollOffsetRef = useRef(SEARCH_BAR_SLOT_HEIGHT);
  const snapFoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [workspaceEditorMode, setWorkspaceEditorMode] = useState<
    'create' | 'rename' | null
  >(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const [workspaceCwd, setWorkspaceCwd] = useState('');
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [appAlert, setAppAlert] = useState<AppAlertContent | null>(null);
  const [closeTarget, setCloseTarget] = useState<HerdQueueAgent | null>(null);
  const closeInFlight = useRef(false);
  const [closingTabKey, setClosingTabKey] = useState<string | null>(null);
  const [agentActionKey, setAgentActionKey] = useState<string | null>(null);
  const [restartTarget, setRestartTarget] = useState<HerdQueueAgent | null>(
    null,
  );
  const [agentMenuTarget, setAgentMenuTarget] = useState<HerdQueueAgent | null>(
    null,
  );
  const [copyTarget, setCopyTarget] = useState<HerdQueueAgent | null>(null);
  const [copyNameDraft, setCopyNameDraft] = useState('');
  const agentActionInFlight = useRef(false);
  const [commandRunnerHostId, setCommandRunnerHostId] = useState<string | null>(null);
  const [targetWorkspaceId, setTargetWorkspaceId] = useState<string | null>(null);
  const [pickingWorkspace, setPickingWorkspace] = useState(false);
  const onlineIds = useMemo(() => new Set(queues.filter(queue => queue.connected).map(queue => queue.id)), [queues]);
  const targetQueue = queues.find(queue => queue.id === commandRunnerHostId && queue.connected);
  const targetWorkspace = targetQueue?.workspaces.find(space => space.workspace_id === targetWorkspaceId);
  const canLaunch = targetQueue?.running && !!targetWorkspace;

  const [tabNameDraft, setTabNameDraft] = useState('');
  const [commandDraft, setCommandDraft] = useState('');
  const commandInputRef = useRef<TextInputInstance | null>(null);
  const workspaceCwdInputRef = useRef<TextInputInstance | null>(null);
  const workspaceActionInFlight = useRef(false);

  useEffect(
    () => () => {
      if (snapFoldTimerRef.current) clearTimeout(snapFoldTimerRef.current);
      if (scrollRetryTimerRef.current) clearTimeout(scrollRetryTimerRef.current);
    },
    [],
  );

  const tuckSearchAboveFoldIfReady = useCallback(
    (viewportHeight: number, contentHeight: number) => {
      if (
        hasInitializedSearchFoldRef.current ||
        viewportHeight <= 0 ||
        contentHeight < viewportHeight + SEARCH_BAR_SLOT_HEIGHT ||
        searchQuery.length > 0 ||
        searchFocusedRef.current
      ) {
        return;
      }
      hasInitializedSearchFoldRef.current = true;
      scrollOffsetRef.current = SEARCH_BAR_SLOT_HEIGHT;
      flatListRef.current?.scrollToOffset({
        offset: SEARCH_BAR_SLOT_HEIGHT,
        animated: false,
      });
    },
    [searchQuery],
  );

  const snapSearchFold = useCallback(
    (offsetY: number) => {
      if (offsetY <= 0 || offsetY >= SEARCH_BAR_SLOT_HEIGHT) return;
      const keepOpen =
        searchQuery.length > 0 ||
        searchFocusedRef.current ||
        offsetY < SEARCH_BAR_SLOT_HEIGHT / 2;
      const target = keepOpen ? 0 : SEARCH_BAR_SLOT_HEIGHT;
      scrollOffsetRef.current = target;
      flatListRef.current?.scrollToOffset({ offset: target, animated: true });
    },
    [searchQuery],
  );

  const showHerdrError = useCallback(
    (error: unknown) => {
      setAppAlert({ title: t('herd.commandFailed'), message: String(error) });
    },
    [t],
  );

  const refreshFromPull = useCallback(async () => {
    if (pullRefreshing) return;
    setPullRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setPullRefreshing(false);
    }
  }, [onRefresh, pullRefreshing]);

  const runWorkspaceAction = useCallback(async (
    action: () => Promise<void>,
  ): Promise<boolean> => {
    try {
      return await runWithInFlightGuard(workspaceActionInFlight, async () => {
        setWorkspaceBusy(true);
        try {
          await action();
        } finally {
          setWorkspaceBusy(false);
        }
      });
    } catch (error) {
      showHerdrError(error);
      return false;
    }
  }, [showHerdrError]);

  const openCommandRunnerForHost = useCallback((queue: HerdHostQueue) => {
    if (!queue.connected) return;
    if (!queue.running || (!queue.herdrEnabled && queue.workspaces.length === 0)) {
      onOpenSshShell(queue.id);
      return;
    }
    setCommandRunnerHostId(queue.id);
    setTabNameDraft('');
    setCommandDraft(agentCommand.trim());
    const space = queue.workspaces.find(item => item.focused) ?? queue.workspaces[0];
    setTargetWorkspaceId(space?.workspace_id ?? null);
    setPickingWorkspace(!space);
  }, [agentCommand, onOpenSshShell]);

  const closeCommandRunner = () => {
    if (workspaceBusy) return;
    setCommandRunnerHostId(null);
  };

  const runCommand = async () => {
    const tabName = tabNameDraft.trim();
    const command = commandDraft.trim();
    if (!canLaunch || !targetQueue || !targetWorkspace || !command) return;
    const launch: TabLaunchIntent = {
      type: 'command',
      command,
    };
    const succeeded = await runWorkspaceAction(() =>
      onLaunchTab(
        targetQueue.id,
        targetWorkspace.workspace_id,
        tabName,
        launch,
      ),
    );
    if (!succeeded) return;
    setTabNameDraft('');
    setCommandDraft('');
    setCommandRunnerHostId(null);
  };

  const closeTab = useCallback(
    async (item: HerdQueueAgent) => {
      if (!onlineIds.has(item.hostId) || agentActionKey) return;
      await runWithInFlightGuard(closeInFlight, async () => {
        setClosingTabKey(herdTabKey(item));
        try {
          await onCloseTab(item.hostId, item.agent.tab_id);
        } catch (error) {
          showHerdrError(error);
        } finally {
          setClosingTabKey(null);
        }
      });
    },
    [agentActionKey, onlineIds, onCloseTab, showHerdrError],
  );

  const { requestClose } = useCommittedCallbacks({
    requestClose: (item: HerdQueueAgent) => {
      // Search can hide a busy sibling pane, but Close ends the whole tab.
      const active = agents.some(other => {
        if (herdTabKey(other) !== herdTabKey(item)) return false;
        const status = herdStatus(other);
        return status === 'working' || status === 'blocked';
      });
      if (active) setCloseTarget(item);
      else void closeTab(item);
    },
  });

  const pendingClose = closeTarget && onlineIds.has(closeTarget.hostId)
    ? agents.find(item => herdAgentKey(item) === herdAgentKey(closeTarget) &&
        herdTabKey(item) === herdTabKey(closeTarget) && !item.coreHierarchy?.delegated)
    : null;
  useEffect(() => {
    if (closeTarget && !pendingClose) setCloseTarget(null);
  }, [closeTarget, pendingClose]);

  const runAgentAction = useCallback(
    async (item: HerdQueueAgent, action: () => Promise<void>) => {
      try {
        return await runWithInFlightGuard(agentActionInFlight, async () => {
          setAgentActionKey(herdAgentKey(item));
          try {
            await action();
          } finally {
            setAgentActionKey(null);
          }
        });
      } catch (error) {
        showHerdrError(error);
        return false;
      }
    },
    [showHerdrError],
  );

  const restart = useCallback(
    (item: HerdQueueAgent) => {
      if (!onRestartAgent) return;
      if (
        herdStatus(item) === 'working' ||
        herdStatus(item) === 'blocked'
      ) {
        setRestartTarget(item);
      } else {
        void runAgentAction(item, () =>
          onRestartAgent(item.hostId, item.agent.terminal_id),
        );
      }
    },
    [onRestartAgent, runAgentAction],
  );

  const openNewWorkspace = () => {
    setWorkspaceName('');
    setWorkspaceCwd('');
    setWorkspaceEditorMode('create');
  };

  const openRenameWorkspace = (workspace: WorkspaceInfo) => {
    setTargetWorkspaceId(workspace.workspace_id);
    setWorkspaceName(workspace.label);
    setWorkspaceCwd('');
    setWorkspaceEditorMode('rename');
  };

  const saveWorkspace = async () => {
    if (!targetQueue?.running) return;
    const hostId = targetQueue.id;
    const succeeded = await runWorkspaceAction(async () => {
      if (workspaceEditorMode === 'create') {
        await onCreateWorkspace(hostId, workspaceName, workspaceCwd);
      } else if (targetWorkspace) {
        await onRenameWorkspace(hostId, targetWorkspace.workspace_id, workspaceName);
      }
    });
    if (succeeded) {
      setWorkspaceEditorMode(null);
      setCommandRunnerHostId(null);
    }
  };

  const closeWorkspace = async (workspace: WorkspaceInfo) => {
    if (!targetQueue?.running || workspaceBusy) return;
    const succeeded = await runWorkspaceAction(() =>
      onCloseWorkspace(targetQueue.id, workspace.workspace_id),
    );
    if (succeeded) setCommandRunnerHostId(null);
  };

  const openSpace = () => {
    if (!canLaunch || !targetQueue || !targetWorkspace) return;
    closeCommandRunner();
    onOpenSpace(targetQueue.id, targetWorkspace.workspace_id).catch(showHerdrError);
  };

  const listedHostIds = useMemo(() => new Set(queues.map(queue => queue.profileId ?? queue.id)), [queues]);

  const visibleSorted = useMemo(
    () =>
      agents.filter(
        item =>
          closingTabKey !== herdTabKey(item) &&
          !(item.coreHierarchy?.delegated && item.coreHierarchy.parentTerminalId) &&
          (!normalizedSearch ||
            [item.tabLabel, item.workspaceLabel, item.hostLabel, item.agent.cwd, item.agent.foreground_cwd,
              ...(item.coreHierarchy ? [herdAgentLabel(item), item.agent.terminal_id] : []),
            ].some(
              value => value?.toLowerCase().includes(normalizedSearch),
            )),
      ),
    [closingTabKey, normalizedSearch, agents],
  );

  const disconnectedHosts = useMemo(
    () =>
      savedHosts.filter(
        host =>
          !listedHostIds.has(host.id) &&
          (!normalizedSearch ||
            [host.name, host.host, host.username].some(value =>
              value?.toLowerCase().includes(normalizedSearch),
            )),
      ),
    [listedHostIds, normalizedSearch, savedHosts],
  );

  const blockedCount = useMemo(
    () => visibleSorted.filter(item => herdStatus(item) === 'blocked').length,
    [visibleSorted],
  );

  const feedItems = useMemo<FeedItem[]>(() => {
    const items: FeedItem[] = [];
    const posOf = (index: number, total: number): GroupPos =>
      total === 1 ? 'only' : index === 0 ? 'first' : index === total - 1 ? 'last' : 'middle';

    for (const queue of queues) {
      const windows = visibleSorted.filter(item => item.hostId === queue.id);
      if (!windows.length && normalizedSearch) continue;
      items.push({
        kind: 'host-header',
        key: `host:${queue.id}`,
        queue,
      });
      for (const group of herdDirectories(windows)) {
        const key = JSON.stringify([queue.id, group.path]);
        const expanded = !!normalizedSearch || !collapsedGroups.has(key);
        items.push({
          kind: 'directory', key, expanded, host: queue.label,
          path: group.path, title: group.label, count: group.items.length,
          blocked: group.blocked, done: group.done,
        });
        if (expanded) group.items.forEach((item, idx) => {
          items.push({
            kind: 'agent',
            key: `agent:${herdAgentKey(item)}`,
            item,
            position: posOf(idx, group.items.length),
          });
        });
      }
    }

    if (disconnectedHosts.length > 0) {
      items.push({
        kind: 'section-header',
        key: 'sec:offline',
        title: 'Disconnected hosts',
        count: disconnectedHosts.length,
      });
      disconnectedHosts.forEach((host, idx) => {
        items.push({
          kind: 'offline-host',
          key: `offline:${host.id}`,
          host,
          connecting: connectingHostIds?.has(host.id) ?? false,
          position: posOf(idx, disconnectedHosts.length),
        });
      });
    }

    return items;
  }, [
    collapsedGroups,
    connectingHostIds,
    disconnectedHosts,
    normalizedSearch,
    queues,
    visibleSorted,
  ]);

  const jumpToSection = useCallback(
    (sectionId: string) => {
      setActiveSection(sectionId);
      const list = flatListRef.current;
      if (!list) return;
      const topFeedOffset =
        searchQuery.length > 0 || searchFocusedRef.current
          ? 0
          : SEARCH_BAR_SLOT_HEIGHT;
      if (sectionId === 'all') {
        scrollOffsetRef.current = topFeedOffset;
        list.scrollToOffset({ offset: topFeedOffset, animated: true });
        return;
      }
      const targetKey =
        sectionId === 'blocked'
          ? feedItems.find(item => item.kind === 'directory' && item.blocked)?.key
          : sectionId === 'offline'
            ? 'sec:offline'
            : sectionId;
      const targetIndex = feedItems.findIndex(item => item.key === targetKey);
      if (targetIndex <= 0) {
        scrollOffsetRef.current = topFeedOffset;
        list.scrollToOffset({ offset: topFeedOffset, animated: true });
        return;
      }
      list.scrollToIndex({
        index: targetIndex,
        animated: true,
        viewPosition: 0,
      });
    },
    [feedItems, searchQuery],
  );

  const totalCount = visibleSorted.length + disconnectedHosts.length;
  const menuItem = agentMenuTarget
    ? agents.find(item => herdAgentKey(item) === herdAgentKey(agentMenuTarget))
    : undefined;
  const menuPreference = menuItem?.control;
  const { viewableKeys, onViewableItemsChanged } = useViewableKeys();

  const renderFeedItem = useCallback(
    ({ item }: ListRenderItemInfo<FeedItem>) => {
      if (item.kind === 'section-header') {
        return (
          <View className="mt-3.5 mb-1.5 flex-row items-center justify-between px-1">
            <Text className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {item.title}
            </Text>
            <Text className="font-mono text-[11px] text-muted-foreground">
              {item.count}
            </Text>
          </View>
        );
      }
      if (item.kind === 'directory') {
        return (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: item.expanded, disabled: !!normalizedSearch }}
            accessibilityLabel={t('herd.directoryOnHost', { directory: item.title || t('herd.unknownDirectory'), host: item.host })}
            accessibilityValue={{ text: [
              t('herd.windowCount', { count: item.count }),
              item.blocked ? t('herd.directoryBlocked', { count: item.blocked }) : '',
              item.done ? t('herd.directoryDone', { count: item.done }) : '',
            ].filter(Boolean).join(', ') }}
            accessibilityHint={item.path || undefined}
            disabled={!!normalizedSearch}
            onPress={hapticPress(() => toggleGroup(item.key))}
            className="min-h-11 flex-row items-center gap-2 px-1"
          >
            <Text className="shrink text-[12.5px] font-semibold text-muted-foreground" numberOfLines={1} ellipsizeMode="head">
              {item.title || t('herd.unknownDirectory')}
            </Text>
            <Text className="font-mono text-[11px] text-muted-foreground">{item.count}</Text>
            <View className="flex-1" />
            {!item.expanded && item.blocked > 0 && (
              <Text className="text-[11px]" style={{ color: colors.blocked }}>{t('herd.directoryBlocked', { count: item.blocked })}</Text>
            )}
            {!item.expanded && item.done > 0 && (
              <Text className="text-[11px]" style={{ color: colors.done }}>{t('herd.directoryDone', { count: item.done })}</Text>
            )}
            {!normalizedSearch && <Icon as={ChevronRight} size={14} color={colors.textSecondary} style={{ transform: [{ rotate: item.expanded ? '90deg' : '0deg' }] }} />}
          </Pressable>
        );
      }
      if (item.kind === 'host-header') {
        const { queue } = item;
        const host = savedHosts.find(profile => profile.id === (queue.profileId ?? queue.id));
        const samples = telemetry?.get(queue.id);
        const latency = samples?.latencyMs ?? null;
        const pending = queue.pending ?? (host && connectingHostIds?.has(host.id) ? 'connecting' : undefined);
        const edit = host && onEditHost ? hapticPress(() => onEditHost(host)) : undefined;
        return (
          <View
            className="-mx-4 mt-3.5 mb-1.5 flex-row items-center"
            style={{ backgroundColor: queue.connected ? colors.surfaceRaised : colorWithAlpha(colors.warning, '30') }}
          >
            <Pressable
              className="min-w-0 flex-1 flex-row items-center justify-between px-5"
              testID={queue.connected ? 'herd-new-session' : undefined}
              accessibilityRole="button"
              accessibilityLabel={queue.connected ? `New session on ${queue.label}` : t('hosts.edit', { host: queue.label })}
              accessibilityHint={queue.connected && edit ? t('hosts.editHint') : undefined}
              hitSlop={{ top: 8, bottom: 8 }}
              onPress={queue.connected ? hapticPress(() => openCommandRunnerForHost(queue)) : edit}
              onLongPress={edit}
            >
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <MachineIcon value={host?.machineIcon} />
                <Text className="shrink text-[14px] font-semibold" numberOfLines={1} accessibilityRole="header">
                  {queue.label}
                </Text>
              </View>
              {queue.connected ? (
                <View className="flex-row items-center gap-2">
                  {latency !== null && (
                    <Text className="font-mono text-[11px] text-muted-foreground">
                      {latency}ms
                    </Text>
                  )}
                  <LatencySparkline samples={samples?.latencyHistory ?? []} fallbackLatencyMs={latency} />
                  <View className="size-7 items-center justify-center">
                    <Icon as={Plus} size={15} color={colors.textSecondary} />
                  </View>
                </View>
              ) : null}
            </Pressable>
            {!queue.connected && (
              <View className="min-h-[34.25px] flex-row items-center gap-2 pr-5">
                <LastSeen
                  status={pending ?? 'disconnected'}
                  timestamp={Math.max(queue.lastActivityMs ?? 0, samples?.lastSuccessMs ?? 0, Date.parse(host?.lastConnectedAt ?? '') || 0)}
                />
                {!pending && host && onConnectSavedHost && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('hosts.connectTo', { host: queue.label })}
                    className="min-h-12 justify-center px-2"
                    onPress={hapticPress(() => onConnectSavedHost(host))}
                  >
                    <Text className="text-sm font-semibold">{t('common.connect')}</Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        );
      }
      if (item.kind === 'offline-host') {
        const radiusStyle = groupedLozengeRadius(item.position);
        const borderStyle = groupedLozengeBorder(item.position, colors.divider);
        return (
          <Pressable
            accessibilityLabel={t('hosts.connectTo', { host: item.host.name })}
            accessibilityHint={onEditHost ? t('hosts.editHint') : undefined}
            disabled={item.connecting}
            accessibilityRole="button"
            className="relative flex-row items-center overflow-hidden px-3.5 py-2.5"
            style={[
              radiusStyle,
              borderStyle,
              {
                backgroundColor: colors.surface,
                opacity: 0.84,
              },
            ]}
            onPress={hapticPress(() => onConnectSavedHost?.(item.host))}
            onLongPress={
              onEditHost ? hapticPress(() => onEditHost(item.host)) : undefined
            }
          >
            <MachineIcon value={item.host.machineIcon} />
            <View className="min-w-0 flex-1 pl-2 pr-2">
              <Text className="text-[14px] font-medium" numberOfLines={1}>
                {item.host.name}
              </Text>
              <Text
                className="mt-0.5 font-mono text-[11.5px] text-muted-foreground"
                numberOfLines={1}
              >
                {`${item.host.username}@${item.host.host}`}
              </Text>
              <LastSeen timestamp={Date.parse(item.host.lastConnectedAt ?? '')} />
            </View>
            <View
              className="rounded-full px-3 py-1.5"
              style={{ backgroundColor: colors.surfaceRaised }}
            >
              {item.connecting ? (
                <ActivityIndicator size="small" color={colors.text} />
              ) : (
                <Text className="text-[12px] font-medium">{t('common.connect')}</Text>
              )}
            </View>
          </Pressable>
        );
      }
      return (
        <AnimationVisibilityProvider
          enabled={viewableKeys.has(item.key)}
        >
          <AgentRow
            client={getClient?.(item.item.hostId)}
            item={item.item}
            position={item.position}
            preference={item.item.control}
            onOpenTerminal={onOpenTerminal}
            onOpenFiles={onOpenFiles}
            readOnly={!onlineIds.has(item.item.hostId)}
            onCloseTab={requestClose}
            busy={agentActionKey === herdAgentKey(item.item)}
            actionPending={agentActionKey !== null || closingTabKey !== null}
            onActions={setAgentMenuTarget}
          />
        </AnimationVisibilityProvider>
      );
    },
    [
      agentActionKey,
      requestClose,
      closingTabKey,
      normalizedSearch,
      savedHosts,
      t,
      colors,
      getClient,
      onlineIds,
      telemetry,
      connectingHostIds,
      onConnectSavedHost,
      onEditHost,
      onOpenFiles,
      onOpenTerminal,
      openCommandRunnerForHost,
      toggleGroup,
      viewableKeys,
    ],
  );

  return (
    <View className="flex-1 bg-background">
      {/* Top M3 Jump Chips + Utility Actions */}
      <View className="flex-row items-center gap-1.5 px-4 pb-2 pt-2">
        <ScrollView
          className="min-w-0 flex-1"
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="flex-row items-center gap-1.5 pr-2"
        >
          <FilterChip
            active={activeSection === 'all'}
            label={`All · ${totalCount}`}
            onPress={() => jumpToSection('all')}
          />
          {blockedCount > 0 ? (
            <FilterChip
              active={activeSection === 'blocked'}
              dotColor={colors.blocked}
              label={`Needs you · ${blockedCount}`}
              onPress={() => jumpToSection('blocked')}
            />
          ) : null}
          {queues.map(queue => (
            <FilterChip
              key={queue.id}
              active={activeSection === `host:${queue.id}`}
              label={queue.label}
              onPress={() => jumpToSection(`host:${queue.id}`)}
            />
          ))}
          {disconnectedHosts.length > 0 ? (
            <FilterChip
              active={activeSection === 'offline'}
              label={`Offline · ${disconnectedHosts.length}`}
              onPress={() => jumpToSection('offline')}
            />
          ) : null}
        </ScrollView>
        {onOpenBrowser || onOpenSettings ? (
          <View className="flex-row items-center gap-0.5">
            {onOpenBrowser ? (
              <Pressable
                accessibilityLabel={t('terminal.openBrowser')}
                accessibilityRole="button"
                className="size-9 items-center justify-center rounded-full"
                onPress={hapticPress(onOpenBrowser)}
              >
                <Icon as={Globe2} size={18} color={colors.textSecondary} />
              </Pressable>
            ) : null}
            {onOpenSettings ? (
              <Pressable
                accessibilityLabel={t('settings.title')}
                accessibilityRole="button"
                className="size-9 items-center justify-center rounded-full"
                onPress={hapticPress(onOpenSettings)}
              >
                <Icon as={SettingsIcon} size={18} color={colors.textSecondary} />
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      <FlatList
        ref={flatListRef}
        className="flex-1"
        contentContainerClassName="px-4"
        contentContainerStyle={{
          paddingBottom: Math.max(bottom, 16) + 32,
          minHeight:
            listViewportHeight > 0
              ? listViewportHeight + SEARCH_BAR_SLOT_HEIGHT
              : undefined,
        }}
        contentOffset={
          Platform.OS === 'ios'
            ? { x: 0, y: SEARCH_BAR_SLOT_HEIGHT }
            : undefined
        }
        data={feedItems}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={12}
        windowSize={7}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={50}
        removeClippedSubviews={Platform.OS === 'android'}
        scrollEventThrottle={16}
        keyExtractor={item => item.key}
        viewabilityConfig={ANIMATION_VIEWABILITY_CONFIG}
        onViewableItemsChanged={onViewableItemsChanged}
        onLayout={event => {
          const nextHeight = event.nativeEvent.layout.height;
          if (nextHeight > 0 && nextHeight !== listViewportHeight) {
            setListViewportHeight(nextHeight);
          }
          tuckSearchAboveFoldIfReady(nextHeight, contentHeightRef.current);
        }}
        onContentSizeChange={(_width, height) => {
          contentHeightRef.current = height;
          tuckSearchAboveFoldIfReady(listViewportHeight, height);
        }}
        onScroll={event => {
          scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
        }}
        onScrollBeginDrag={() => {
          if (snapFoldTimerRef.current) {
            clearTimeout(snapFoldTimerRef.current);
            snapFoldTimerRef.current = null;
          }
        }}
        onMomentumScrollBegin={() => {
          if (snapFoldTimerRef.current) {
            clearTimeout(snapFoldTimerRef.current);
            snapFoldTimerRef.current = null;
          }
        }}
        onScrollEndDrag={event => {
          const y = event.nativeEvent.contentOffset.y;
          scrollOffsetRef.current = y;
          if (snapFoldTimerRef.current) clearTimeout(snapFoldTimerRef.current);
          snapFoldTimerRef.current = setTimeout(() => {
            snapFoldTimerRef.current = null;
            snapSearchFold(scrollOffsetRef.current);
          }, 60);
        }}
        onMomentumScrollEnd={event => {
          const y = event.nativeEvent.contentOffset.y;
          scrollOffsetRef.current = y;
          snapSearchFold(y);
        }}
        onScrollToIndexFailed={info => {
          flatListRef.current?.scrollToOffset({
            offset: info.averageItemLength * info.index + SEARCH_BAR_SLOT_HEIGHT,
            animated: true,
          });
          if (scrollRetryTimerRef.current) {
            clearTimeout(scrollRetryTimerRef.current);
          }
          scrollRetryTimerRef.current = setTimeout(() => {
            scrollRetryTimerRef.current = null;
            flatListRef.current?.scrollToIndex({
              index: info.index,
              animated: true,
              viewPosition: 0,
            });
          }, 120);
        }}
        renderItem={renderFeedItem}
        refreshControl={
          <RefreshControl
            refreshing={pullRefreshing}
            onRefresh={refreshFromPull}
            tintColor={colors.textSecondary}
            colors={[colors.text]}
          />
        }
        ListHeaderComponent={
          <View>
            {/* M3 Search Bar tucked above the fold; pull down to reveal */}
            <View
              className="justify-end pb-1 pt-2"
              style={{ height: SEARCH_BAR_SLOT_HEIGHT }}
            >
              <View
                className="h-12 flex-row items-center gap-2 rounded-full pl-3.5 pr-1.5"
                style={{ backgroundColor: colors.surfaceContainer }}
              >
                <Icon as={Search} size={18} color={colors.textSecondary} />
                <TextInput
                  accessibilityLabel={t('herd.searchAgents')}
                  autoCapitalize="none"
                  autoCorrect={false}
                  className="min-w-0 flex-1 text-[14px]"
                  placeholder="Search spaces, hosts..."
                  placeholderTextColor={colors.textTertiary}
                  returnKeyType="search"
                  style={{ color: colors.text }}
                  value={searchQuery}
                  onFocus={() => {
                    searchFocusedRef.current = true;
                  }}
                  onBlur={() => {
                    searchFocusedRef.current = false;
                  }}
                  onChangeText={setSearchQuery}
                />
                {searchQuery.length > 0 ? (
                  <Pressable
                    accessibilityLabel={t('herd.closeSearch')}
                    accessibilityRole="button"
                    className="size-9 items-center justify-center rounded-full"
                    onPress={hapticPress(() => setSearchQuery(''))}
                  >
                    <Icon as={X} size={16} color={colors.textSecondary} />
                  </Pressable>
                ) : null}
              </View>
            </View>
            {singleQueue?.connected ? (
              <HerdHostSetup
                key={singleQueue.id}
                queue={singleQueue}
                progress={herdrInstallations[singleQueue.id]}
                onCheck={onCheckHerdr}
                onInstall={onInstallHerdr}
                onOpenInstallation={onOpenHerdrInstallation}
                onStart={onStartServer}
                onOpenSsh={onOpenSshShell}
              />
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <View className="min-h-[360px] items-center justify-center p-7">
            <View className="size-16 items-center justify-center rounded-full bg-muted">
              <Icon as={normalizedSearch ? Search : Sparkles} size={28} />
            </View>
            <Text className="mt-[18px] text-xl font-semibold leading-[26px]">
              {t(
                normalizedSearch ? 'herd.noMatchingAgents' : 'herd.noAgents',
              )}
            </Text>
            <Text className="mt-2 text-center text-sm leading-5 text-muted-foreground">
              {normalizedSearch
                ? t('herd.noMatchingAgentsCopy')
                : t('herd.noAgentsMerged')}
            </Text>
          </View>
        }
      />

      <Modal
        animationType="fade"
        onRequestClose={closeCommandRunner}
        statusBarTranslucent
        transparent
        visible={!!targetQueue && !workspaceEditorMode}
      >
        <KeyboardAvoidingView
          behavior="padding" automaticOffset
          className="flex-1 justify-end bg-black/50"
        >
          <Pressable
            accessibilityLabel={t('herd.closeTabLauncher')}
            className="flex-1"
            onPress={closeCommandRunner}
          />
          <GlassSurface
            {...APP_FROSTED_GLASS_SURFACE_PROPS}
            className="rounded-t-3xl px-4 pt-3"
            fallbackClassName="bg-background"
            style={commandSheetStyle(bottom)}
          >
            <View className="mb-3 flex-row items-center">
              <View className={cn('size-10 items-center justify-center rounded-full', appGlassEnabled ? 'bg-muted/40' : 'bg-muted')}>
                <Icon as={pickingWorkspace ? Layers3 : Play} size={18} />
              </View>
              <View className="min-w-0 flex-1 px-3">
                <Text className="text-[17px] font-bold">
                  {t(pickingWorkspace ? 'herd.chooseSpace' : 'herd.runCommand')}
                </Text>
                <Text className="text-[11px] text-muted-foreground">
                  {t(pickingWorkspace ? 'rail.actionsHint' : 'herd.runCommandCopy')}
                </Text>
              </View>
              <Button
                accessibilityLabel={t('herd.closeTabLauncher')}
                className="size-10 rounded-full px-0"
                disabled={workspaceBusy}
                variant="ghost"
                onPress={closeCommandRunner}
              >
                <Icon as={X} size={19} />
              </Button>
            </View>

            {pickingWorkspace ? (
              <ScrollView className="max-h-72" keyboardShouldPersistTaps="handled">
                {targetQueue?.workspaces.map(space => (
                  <RailItemButton
                    key={space.workspace_id}
                    label={space.label}
                    accessibilityLabel={space.label}
                    accessibilityState={{ selected: space.workspace_id === targetWorkspaceId }}
                    disabled={workspaceBusy || !targetQueue.running}
                    variant="ghost"
                    className="h-12 justify-start"
                    actions={[
                      { id: RailAction.Rename, accessibilityLabel: t('rail.rename'), onPress: () => openRenameWorkspace(space) },
                      { id: RailAction.Close, accessibilityLabel: t('rail.closeWorkspace', { workspace: space.label }), onPress: () => closeWorkspace(space) },
                    ]}
                    onPress={() => {
                      setTargetWorkspaceId(space.workspace_id);
                      setPickingWorkspace(false);
                    }}
                  >
                    <Text numberOfLines={1}>{space.label}</Text>
                  </RailItemButton>
                ))}
                <Button variant="ghost" disabled={workspaceBusy || !targetQueue?.running} onPress={openNewWorkspace}>
                  <Icon as={Plus} size={16} />
                  <Text>{t('rail.newWorkspace')}</Text>
                </Button>
              </ScrollView>
            ) : (
              <>
                <View className="mb-2 flex-row gap-2">
                  <Button
                    accessibilityLabel={t('rail.space')}
                    className="min-w-0 flex-1 justify-start"
                    disabled={workspaceBusy}
                    variant="ghost"
                    onPress={() => setPickingWorkspace(true)}
                  >
                    <Icon as={Layers3} size={16} />
                    <Text className="shrink" numberOfLines={1}>{targetWorkspace?.label ?? t('rail.space')}</Text>
                    <Icon as={ChevronRight} size={16} />
                  </Button>
                  <Button
                    testID="herd-open-space"
                    accessibilityLabel={t('herd.openSpace')}
                    disabled={!canLaunch || workspaceBusy}
                    variant="ghost"
                    onPress={hapticPress(openSpace)}
                  >
                    <Icon as={SquareTerminal} size={16} />
                    <Text>{t('herd.open')}</Text>
                  </Button>
                </View>
                <View
                  collapsable={false}
                  className={cn('relative z-10 gap-2', appGlassBackgroundClassName(appGlassEnabled))}
                >
                  <Input
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoFocus={Platform.OS !== 'android'}
                    accessibilityLabel={t('herd.tabName')}
                    className="h-12 font-mono text-[14px]"
                    editable={!workspaceBusy}
                    placeholder={t('herd.tabNamePlaceholder')}
                    placeholderTextColor={colors.textTertiary}
                    returnKeyType="next"
                    value={tabNameDraft}
                    onChangeText={setTabNameDraft}
                    onSubmitEditing={() => commandInputRef.current?.focus()}
                  />
                  <View className="flex-row items-center gap-2">
                    <Input
                      ref={commandInputRef}
                      autoCapitalize="none"
                      autoCorrect={false}
                      className="h-12 min-w-0 flex-1 font-mono text-[14px]"
                      editable={!workspaceBusy}
                      placeholder={t('herd.commandPlaceholder')}
                      placeholderTextColor={colors.textTertiary}
                      returnKeyType="go"
                      value={commandDraft}
                      onChangeText={setCommandDraft}
                      onSubmitEditing={() => {
                        reportBackgroundFailure(runCommand(), 'workspace-command');
                      }}
                    />
                    <Button
                      accessibilityLabel={t('herd.runCommand')}
                      className="size-12 rounded-full px-0"
                      disabled={!canLaunch || workspaceBusy || !commandDraft.trim()}
                      onPress={hapticPress(runCommand)}
                    >
                      <Icon as={Play} size={18} />
                    </Button>
                  </View>
                </View>

                <View className="mb-1 mt-4 flex-row items-center gap-2 px-1">
                  <Icon as={History} size={15} color={colors.textSecondary} />
                  <Text className="text-[12px] font-semibold text-muted-foreground">
                    {t('herd.commandHistory')}
                  </Text>
                </View>
                {commandHistory.length === 0 ? (
                  <View className="h-20 items-center justify-center px-6">
                    <Text className="text-center text-[13px] text-muted-foreground">
                      {t('herd.commandHistoryEmpty')}
                    </Text>
                  </View>
                ) : (
                  <ScrollView
                    className="max-h-52"
                    keyboardShouldPersistTaps="always"
                    showsVerticalScrollIndicator={false}
                  >
                    {commandHistory.map((entry, index) => (
                      <Button
                        key={entry}
                        accessibilityLabel={t('herd.useCommandHistory', {
                          command: entry,
                        })}
                        className={
                          index > 0
                            ? 'min-h-11 justify-start rounded-none border-t border-border px-2.5 py-2'
                            : 'min-h-11 justify-start rounded-none px-2.5 py-2'
                        }
                        disabled={workspaceBusy}
                        size="content"
                        variant="ghost"
                        onPress={hapticPress(() => {
                          setCommandDraft(entry);
                        })}
                      >
                        <Text
                          className="min-w-0 flex-1 text-left font-mono text-[13px] leading-[18px]"
                          numberOfLines={1}
                          style={{ fontFamily: terminalFontFamily }}
                        >
                          {entry}
                        </Text>
                      </Button>
                    ))}
                  </ScrollView>
                )}
              </>
            )}
          </GlassSurface>
        </KeyboardAvoidingView>
      </Modal>
      <ResourceEditorSheet
        busy={workspaceBusy}
        context={targetQueue?.label}
        icon={Layers3}
        onClose={() => { setWorkspaceEditorMode(null); closeCommandRunner(); }}
        onSave={saveWorkspace}
        title={
          workspaceEditorMode === 'rename'
            ? t('herd.renameSpace')
            : t('rail.newWorkspace')
        }
        visible={workspaceEditorMode !== null && !!targetQueue}
      >
        <ResourceEditorField label={t('herd.labelOptional')}>
          <Input
            accessibilityLabel={t('herd.labelOptional')}
            autoFocus
            autoCorrect={false}
            editable={!workspaceBusy}
            returnKeyType={workspaceEditorMode === 'create' ? 'next' : 'done'}
            selectTextOnFocus={workspaceEditorMode === 'rename'}
            value={workspaceName}
            onChangeText={setWorkspaceName}
            onSubmitEditing={
              workspaceEditorMode === 'create'
                ? () => workspaceCwdInputRef.current?.focus()
                : () => {
                    reportBackgroundFailure(saveWorkspace(), 'workspace-save');
                  }
            }
            placeholder={t('herd.labelOptional')}
            placeholderTextColor={colors.textTertiary}
          />
        </ResourceEditorField>
        {workspaceEditorMode === 'create' ? (
          <ResourceEditorField label={t('herd.workingDirectoryOptional')}>
            <Input
              ref={workspaceCwdInputRef}
              accessibilityLabel={t('herd.workingDirectoryOptional')}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!workspaceBusy}
              returnKeyType="done"
              value={workspaceCwd}
              onChangeText={setWorkspaceCwd}
              onSubmitEditing={() => {
                reportBackgroundFailure(saveWorkspace(), 'workspace-save');
              }}
              placeholder="~"
              placeholderTextColor={colors.textTertiary}
            />
          </ResourceEditorField>
        ) : null}
      </ResourceEditorSheet>
      <AppAlertPopup
        message={appAlert?.message}
        title={appAlert?.title || ''}
        visible={appAlert !== null}
        onClose={() => setAppAlert(null)}
      />
      <AgentActionsPopup
        corePinned={menuItem?.corePinned}
        onPinChange={menuItem && onSetAgentPinned
          ? pinned => { void runAgentAction(menuItem, () =>
              onSetAgentPinned(menuItem.hostId, menuItem.agent.terminal_id, pinned)); }
          : undefined}
        onMarkUnread={menuItem && onMarkAgentUnread
          ? () => {
              setAgentMenuTarget(null);
              void runAgentAction(menuItem, () =>
                onMarkAgentUnread(menuItem.hostId, menuItem.agent.terminal_id));
            }
          : undefined}
        visible={!!menuItem && onlineIds.has(menuItem.hostId)}
        label={menuItem ? herdAgentLabel(menuItem) : ''}
        kind={menuItem?.agent.agent}
        session={menuItem?.agent.agent_session}
        preference={menuPreference}
        busy={agentActionKey !== null}
        onClose={() => setAgentMenuTarget(null)}
        onRestart={
          menuItem && onRestartAgent
            ? () => {
                setAgentMenuTarget(null);
                restart(menuItem);
              }
            : undefined
        }
        onCopy={
          menuItem && onCopyAgent
            ? () => {
                setAgentMenuTarget(null);
                setCopyNameDraft('');
                setCopyTarget(menuItem);
              }
            : undefined
        }
      />
      <ResourceEditorSheet
        visible={copyTarget !== null && onlineIds.has(copyTarget.hostId)}
        title={t('herd.copyAgent')}
        context={copyTarget?.tabLabel}
        icon={Copy}
        busy={agentActionKey !== null}
        saveLabel={t('herd.copyAgent')}
        onClose={() => setCopyTarget(null)}
        onSave={async () => {
          if (!copyTarget || !onCopyAgent) return;
          const target = copyTarget;
          await runAgentAction(target, () =>
            onCopyAgent(
              target.hostId,
              target.agent.terminal_id,
              copyNameDraft.trim() || undefined,
            ),
          );
          setCopyTarget(null);
        }}
      >
        <ResourceEditorField label={t('herd.tabName')}>
          <Input
            accessibilityLabel={t('herd.tabName')}
            autoCapitalize="none"
            autoCorrect={false}
            editable={agentActionKey === null}
            onChangeText={setCopyNameDraft}
            placeholder={t('herd.tabNamePlaceholder')}
            value={copyNameDraft}
          />
        </ResourceEditorField>
      </ResourceEditorSheet>
      {pendingClose && (
        <ConfirmationPopup
          visible
          title={t('herd.confirmCloseTab', { tab: pendingClose.tabLabel, host: pendingClose.hostLabel })}
          copy={t('herd.closeActiveTabCopy')}
          confirmLabel={t('common.close')}
          onCancel={() => setCloseTarget(null)}
          onConfirm={() => {
            setCloseTarget(null);
            void closeTab(pendingClose);
          }}
        />
      )}
      <ConfirmationPopup
        visible={restartTarget !== null && onlineIds.has(restartTarget.hostId)}
        title={t('herd.restartAgent')}
        copy={t('herd.restartBusyCopy')}
        confirmLabel={t('herd.restartNow')}
        onCancel={() => setRestartTarget(null)}
        onConfirm={() => {
          const target = restartTarget;
          setRestartTarget(null);
          if (target && onRestartAgent)
            void runAgentAction(target, () =>
              onRestartAgent(target.hostId, target.agent.terminal_id),
            );
        }}
      />
    </View>
  );
});

function LastSeen({ timestamp, status }: {
  timestamp: number;
  status?: 'connecting' | 'reconnecting' | 'disconnected';
}) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  const known = timestamp > 0 && Number.isFinite(timestamp);
  useEffect(() => {
    if (!known) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      timer = setTimeout(tick, 60_000 - Math.max(0, current - timestamp) % 60_000);
    };
    tick();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') tick();
      else clearTimeout(timer);
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [known, timestamp]);

  if (!known) {
    return status ? (
      <Text className="text-[11px] text-muted-foreground" accessibilityLabel={t(`status.${status}`)}>—</Text>
    ) : null;
  }
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60_000));
  const duration = minutes < 1 ? '<1m' : minutes < 60 ? `${minutes}m`
    : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
  const lastSeen = t('hosts.lastSeen', { duration });
  return (
    <Text
      className="text-[11px] text-muted-foreground"
      accessibilityLabel={status ? `${t(`status.${status}`)}, ${lastSeen}` : undefined}
    >
      {lastSeen}
    </Text>
  );
}

function commandSheetStyle(bottomInset: number) {
  return {
    paddingBottom: Math.max(16, bottomInset),
  };
}

function groupedLozengeRadius(position: 'only' | 'first' | 'middle' | 'last') {
  const top = position === 'only' || position === 'first' ? radii.md : 0;
  const bottom = position === 'only' || position === 'last' ? radii.md : 0;
  return {
    borderTopLeftRadius: top,
    borderTopRightRadius: top,
    borderBottomLeftRadius: bottom,
    borderBottomRightRadius: bottom,
  };
}

function groupedLozengeBorder(
  position: 'only' | 'first' | 'middle' | 'last',
  borderColor: string,
) {
  return {
    borderColor,
    borderTopWidth: 1,
    borderRightWidth: 1,
    borderBottomWidth: position === 'only' || position === 'last' ? 1 : 0,
    borderLeftWidth: 1,
  };
}

const LATENCY_SPARKLINE_WIDTH = 56;
const LATENCY_SPARKLINE_HEIGHT = 16;
const LATENCY_SPARKLINE_PAD_X = 2;
const LATENCY_SPARKLINE_PAD_Y = 2.5;
const MIN_OUTAGE_BAND_WIDTH = 2.5;

const LatencySparkline = memo(function LatencySparklineComponent({
  samples,
  fallbackLatencyMs,
}: {
  samples: readonly LatencySample[];
  fallbackLatencyMs: number | null;
}) {
  const { colors } = useTheme();
  const effectiveSamples: readonly LatencySample[] =
    samples.length > 0
      ? samples
      : fallbackLatencyMs !== null
        ? [{ timestampMs: 0, latencyMs: fallbackLatencyMs }]
        : [];
  if (effectiveSamples.length === 0) return null;

  const endMs = effectiveSamples[effectiveSamples.length - 1].timestampMs;
  const startMs = endMs - LATENCY_HISTORY_WINDOW_MS;
  const visible = effectiveSamples.filter(
    sample => sample.timestampMs >= startMs && sample.timestampMs <= endMs,
  );
  if (visible.length === 0) return null;

  const plotW = LATENCY_SPARKLINE_WIDTH - LATENCY_SPARKLINE_PAD_X * 2;
  const plotH = LATENCY_SPARKLINE_HEIGHT - LATENCY_SPARKLINE_PAD_Y * 2;
  const xForTime = (timestampMs: number) => {
    const t = Math.max(
      0,
      Math.min(1, (timestampMs - startMs) / LATENCY_HISTORY_WINDOW_MS),
    );
    return LATENCY_SPARKLINE_PAD_X + t * plotW;
  };

  let minVal = Infinity;
  let maxVal = -Infinity;
  let latestConnectedMs: number | null = null;
  for (const sample of visible) {
    if (sample.latencyMs === null) continue;
    if (sample.latencyMs < minVal) minVal = sample.latencyMs;
    if (sample.latencyMs > maxVal) maxVal = sample.latencyMs;
    latestConnectedMs = sample.latencyMs;
  }

  const hasConnected = latestConnectedMs !== null;
  const low = hasConnected ? Math.max(0, minVal - 5) : 0;
  const high = hasConnected ? Math.max(maxVal + 5, low + 20) : 20;
  const yForLatency = (latencyMs: number) =>
    LATENCY_SPARKLINE_PAD_Y +
    (1 - (latencyMs - low) / (high - low)) * plotH;

  const strokeColor =
    latestConnectedMs === null || latestConnectedMs >= HIGH_LATENCY_TRIGGER_MS
      ? colors.blocked
      : latestConnectedMs > HIGH_LATENCY_RECOVERY_MS
        ? colors.warning
        : colors.working;

  const segments: Array<Array<{ x: number; y: number }>> = [];
  const outages: Array<{ startX: number; endX: number }> = [];
  let currentSegment: Array<{ x: number; y: number }> = [];
  let prevConnectedSample: { timestampMs: number; latencyMs: number } | null = null;
  let openOutageStartX: number | null = null;

  for (const sample of visible) {
    const x = xForTime(sample.timestampMs);
    if (sample.latencyMs === null) {
      if (currentSegment.length > 0) {
        segments.push(currentSegment);
        currentSegment = [];
      }
      if (openOutageStartX === null) {
        openOutageStartX =
          prevConnectedSample &&
          sample.timestampMs - prevConnectedSample.timestampMs <= LATENCY_OUTAGE_GAP_MS
            ? xForTime(prevConnectedSample.timestampMs)
            : x;
      }
      continue;
    }

    if (openOutageStartX !== null) {
      outages.push({ startX: openOutageStartX, endX: x });
      openOutageStartX = null;
    } else if (
      prevConnectedSample &&
      sample.timestampMs - prevConnectedSample.timestampMs > LATENCY_OUTAGE_GAP_MS
    ) {
      if (currentSegment.length > 0) {
        segments.push(currentSegment);
        currentSegment = [];
      }
      outages.push({
        startX: xForTime(prevConnectedSample.timestampMs),
        endX: x,
      });
    }

    currentSegment.push({ x, y: yForLatency(sample.latencyMs) });
    prevConnectedSample = {
      timestampMs: sample.timestampMs,
      latencyMs: sample.latencyMs,
    };
  }

  if (currentSegment.length > 0) segments.push(currentSegment);
  if (openOutageStartX !== null) {
    outages.push({ startX: openOutageStartX, endX: xForTime(endMs) });
  }

  const lastSample = visible[visible.length - 1];
  const lastX = xForTime(lastSample.timestampMs);
  const lastY =
    lastSample.latencyMs !== null
      ? yForLatency(lastSample.latencyMs)
      : LATENCY_SPARKLINE_HEIGHT - 1;
  const endpointColor =
    lastSample.latencyMs === null ? colors.blocked : strokeColor;
  const outageBandFill = colorWithAlpha(colors.blocked, '30');

  return (
    <Svg
      accessible={false}
      importantForAccessibility="no"
      width={LATENCY_SPARKLINE_WIDTH}
      height={LATENCY_SPARKLINE_HEIGHT}
      viewBox={`0 0 ${LATENCY_SPARKLINE_WIDTH} ${LATENCY_SPARKLINE_HEIGHT}`}
    >
      <Line
        x1={LATENCY_SPARKLINE_PAD_X}
        y1={LATENCY_SPARKLINE_HEIGHT - 1}
        x2={LATENCY_SPARKLINE_WIDTH - LATENCY_SPARKLINE_PAD_X}
        y2={LATENCY_SPARKLINE_HEIGHT - 1}
        stroke={colors.divider}
        strokeWidth={1}
      />
      {outages.map((outage, index) => {
        const bandWidth = Math.max(
          MIN_OUTAGE_BAND_WIDTH,
          outage.endX - outage.startX,
        );
        const bandX = Math.min(
          outage.startX,
          LATENCY_SPARKLINE_WIDTH - LATENCY_SPARKLINE_PAD_X - bandWidth,
        );
        return (
          <Fragment key={`outage-${index}`}>
            <Rect
              x={bandX}
              y={1}
              width={bandWidth}
              height={LATENCY_SPARKLINE_HEIGHT - 2}
              rx={1}
              fill={outageBandFill}
            />
            <Line
              x1={bandX}
              y1={LATENCY_SPARKLINE_HEIGHT - 1}
              x2={bandX + bandWidth}
              y2={LATENCY_SPARKLINE_HEIGHT - 1}
              stroke={colors.blocked}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          </Fragment>
        );
      })}
      {segments.map((segment, index) =>
        segment.length >= 2 ? (
          <Path
            key={`seg-${index}`}
            d={segment
              .map(
                (point, pointIndex) =>
                  `${pointIndex === 0 ? 'M' : 'L'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`,
              )
              .join(' ')}
            fill="none"
            stroke={strokeColor}
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <Circle
            key={`seg-${index}`}
            cx={segment[0].x}
            cy={segment[0].y}
            r={1.5}
            fill={strokeColor}
          />
        ),
      )}
      <Circle cx={lastX} cy={lastY} r={1.8} fill={endpointColor} />
    </Svg>
  );
});

function FilterChip({
  active,
  dotColor,
  label,
  onPress,
}: {
  active: boolean;
  dotColor?: string;
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      className="h-8 flex-row items-center gap-1.5 rounded-lg px-3"
      style={{
        backgroundColor: active ? colors.primaryContainer : 'transparent',
        borderWidth: 1,
        borderColor: active ? 'transparent' : colors.divider,
      }}
      onPress={hapticPress(onPress)}
    >
      {dotColor ? (
        <View
          className="size-1.5 rounded-full"
          style={{ backgroundColor: dotColor }}
        />
      ) : null}
      <Text
        className="text-[12px] font-medium"
        style={{
          color: active ? colors.onPrimaryContainer : colors.textSecondary,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const AgentRow = memo(
  function AgentRowComponent({
    client,
    item,
    position,
    preference,
    readOnly,
    onCloseTab,
    onOpenTerminal,
    onOpenFiles,
    onActions,
    busy,
    actionPending,
  }: {
    client?: HerdrClient;
    item: HerdQueueAgent;
    position: GroupPos;
    preference?: AgentControlView;
    readOnly: boolean;
    onCloseTab: (item: HerdQueueAgent) => void;
    onOpenTerminal: (hostId: string, agent: AgentInfo) => void;
    onOpenFiles: (hostId: string, agent: AgentInfo) => void;
    onActions: (item: HerdQueueAgent) => void;
    busy: boolean;
    actionPending: boolean;
  }) {
    const { colors } = useTheme();
    const { t } = useTranslation();
    const { agent } = item;
    const git = useCachedRemoteGitState(client, agent.foreground_cwd || agent.cwd);
    const gitLabel = [
      git.branch,
      git.changedFiles === undefined ? undefined
        : git.changedFiles ? t('herd.gitChanges', { count: git.changedFiles }) : t('herd.gitClean'),
    ].filter(Boolean).join(HERD_AGENT_LABEL_SEPARATOR);
    const rowLabel = herdAgentLabel(item);
    const conversationTitle = useTranscriptTitle(item.hostId, agent);
    const translateX = useSharedValue(0);
    const [revealed, setRevealed] = useState(false);
    const delegated = item.coreHierarchy?.delegated ?? false;
    const gestureDisabled = readOnly || actionPending || delegated;
    const agentLabel =
      agent.agent_session?.agent.trim() || agent.agent?.trim();
    const hasChatSession = Boolean(
      chatAgentForPane(agent) &&
      (preference?.sessionId?.trim() || agent.chat?.identityAvailable),
    );
    const status = herdStatus(item);
    const detail = agentLabel === 'codex' && status !== 'idle' && status === paneDisplayStatus(agent)
      ? agent.title?.trim() : undefined;
    const subtitle = detail && detail !== rowLabel && detail.toLowerCase() !== status && detail !== 'Working'
      ? detail : conversationTitle;
    const isBlocked = status === 'blocked';
    const rawState = busy
      ? t('herd.applyingAgentAction')
      : agent.state_labels?.[status] || status;
    const stateLabel =
      rawState.length > 0
        ? rawState.charAt(0).toUpperCase() + rawState.slice(1)
        : rawState;
    const tone = status === 'idle'
      ? sessionTabStatusColor(status, item.terminalStatus, colors)
      : statusColor(status, colors);
    const spaceName =
      item.workspaceLabel ||
      (agent.foreground_cwd || agent.cwd || '').split('/').filter(Boolean).pop() ||
      t('herd.untitledTask');
    const radiusStyle = groupedLozengeRadius(position);
    const borderStyle = groupedLozengeBorder(
      position,
      isBlocked ? colorWithAlpha(colors.blocked, '33') : colors.divider,
    );

    const contentStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: translateX.value }],
    }));
    const revealStyle = useAnimatedStyle(() => ({
      width: Math.max(0, -translateX.value),
    }));
    const settle = useCallback((open: boolean) => {
      setRevealed(open);
      translateX.value = withSpring(open ? -HERD_TAB_ACTION_WIDTH : 0, DEFAULT_SPRING_CONFIG);
    }, [translateX]);

    useEffect(() => {
      if (gestureDisabled) settle(false);
    }, [gestureDisabled, settle]);

    const panResponder = useMemo(() => PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_event, gesture) =>
        !gestureDisabled && shouldClaimHerdTabSwipe(gesture.dx, gesture.dy, revealed),
      onPanResponderGrant: () => cancelAnimation(translateX),
      onPanResponderMove: (_event, gesture) => {
        translateX.value = herdTabSwipeOffset(gesture.dx, revealed);
      },
      onPanResponderRelease: (_event, gesture) => {
        settle(shouldRevealHerdTabAction(gesture.dx, gesture.vx, revealed));
      },
      onPanResponderTerminate: () => settle(false),
      onPanResponderTerminationRequest: () => false,
    }), [gestureDisabled, revealed, settle, translateX]);

    const requestClose = () => {
      settle(false);
      if (!gestureDisabled) onCloseTab(item);
    };
    const closeLabel = t('session.closeTab', { tab: item.tabLabel });

    return (
        <View className="relative overflow-hidden" style={radiusStyle}>
          <Animated.View
            className="absolute inset-y-0 right-0 overflow-hidden bg-destructive"
            style={revealStyle}
            accessibilityElementsHidden={!revealed}
            importantForAccessibility={revealed ? 'yes' : 'no-hide-descendants'}
          >
            <View
              className="absolute inset-y-0 right-0 items-center justify-center"
              style={{ width: HERD_TAB_ACTION_WIDTH }}
            >
              <Text accessible={false} className="text-sm font-semibold text-destructive-foreground">
                {t('common.close')}
              </Text>
              {revealed && !gestureDisabled && (
                <Pressable
                  className="absolute inset-0"
                  accessibilityRole="button"
                  accessibilityLabel={closeLabel}
                  onPress={hapticPress(requestClose)}
                />
              )}
            </View>
          </Animated.View>
          <Animated.View
            className="relative overflow-hidden"
            style={[
              radiusStyle,
              borderStyle,
              contentStyle,
              {
                backgroundColor: isBlocked
                  ? colors.blockedContainer
                  : colors.surface,
              },
            ]}
            {...panResponder.panHandlers}
          >
            {isBlocked ? (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  top: 8,
                  right: 8,
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  backgroundColor: colors.blocked,
                }}
              />
            ) : null}
            <Pressable
              accessibilityActions={
                readOnly
                  ? undefined
                  : [
                      { name: 'agent-actions', label: t('herd.agentActions') },
                      {
                        name: 'open-files',
                        label: t('terminal.openFiles'),
                      },
                      ...(!gestureDisabled && !revealed ? [{
                        name: 'close-tab',
                        label: closeLabel,
                      }] : []),
                    ]
              }
              accessibilityLabel={
                t('herd.openAgentTerminal', {
                  agent: rowLabel,
                  host: item.hostLabel,
                }) +
                `, ${stateLabel}` +
                (subtitle ? `, ${subtitle}` : '')
              }
              accessibilityRole="button"
              className="min-h-[62px] w-full flex-row items-center gap-2.5 px-3.5 py-2.5"
              onAccessibilityAction={event => {
                if (readOnly || actionPending) return;
                if (event.nativeEvent.actionName === 'agent-actions') {
                  onActions(item);
                } else if (event.nativeEvent.actionName === 'open-files') {
                  onOpenFiles(item.hostId, agent);
                } else if (event.nativeEvent.actionName === 'close-tab' && !delegated) {
                  requestClose();
                }
              }}
              onPress={hapticPress(() => revealed ? settle(false) : onOpenTerminal(item.hostId, agent))}
              onLongPress={
                readOnly || actionPending
                  ? undefined
                  : hapticPress(() => onActions(item))
              }
            >
              <View className="min-w-0 flex-1">
                <View className="flex-row items-center gap-1.5">
                  <Text
                    className="min-w-0 flex-1 text-[14px] font-semibold leading-[19px]"
                    numberOfLines={1}
                  >
                    {rowLabel}
                  </Text>
                  {hasChatSession ? (
                    <Icon
                      as={BookOpen}
                      size={13}
                      color={colors.textTertiary}
                    />
                  ) : null}
                  {item.corePinned ? (
                    <Icon as={Pin} size={13} color={colors.textTertiary} />
                  ) : null}
                </View>

                {/* Leading agent icon directly to the left of space name */}
                <View className="mt-1 min-w-0 flex-row items-center gap-1.5">
                  {agentLabel ? (
                    <AgentTypeIcon agent={agentLabel} />
                  ) : (
                    <Icon
                      as={TerminalIcon}
                      size={13}
                      color={isBlocked ? colors.blocked : colors.textTertiary}
                    />
                  )}
                  <Text
                    className="min-w-0 shrink font-mono text-[11.5px] leading-[15px] text-muted-foreground"
                    numberOfLines={1}
                  >
                    {gitLabel
                      ? `${spaceName}${HERD_AGENT_LABEL_SEPARATOR}${gitLabel}`
                      : spaceName}
                  </Text>
                </View>

                {subtitle ? (
                  <Text
                    className="mt-0.5 text-[11px] leading-[15px] text-muted-foreground"
                    numberOfLines={1}
                  >
                    {subtitle}
                  </Text>
                ) : null}
              </View>

              <View
                className="items-end justify-center pl-1"
                style={isBlocked ? { paddingTop: 6 } : undefined}
              >
                <Text
                  className="text-[11px] font-semibold"
                  style={{ color: tone }}
                >
                  {stateLabel}
                </Text>
              </View>
            </Pressable>
          </Animated.View>
        </View>
    );
  },
  (previous, next) =>
    previous.preference === next.preference &&
    previous.item.agent === next.item.agent &&
    previous.item.hostId === next.item.hostId &&
    previous.item.hostLabel === next.item.hostLabel &&
    previous.item.workspaceLabel === next.item.workspaceLabel &&
    previous.item.tabLabel === next.item.tabLabel &&
    previous.item.corePinned === next.item.corePinned &&
    previous.item.coreHierarchy === next.item.coreHierarchy &&
    previous.position === next.position &&
    previous.readOnly === next.readOnly &&
    previous.busy === next.busy &&
    previous.actionPending === next.actionPending &&
    previous.onCloseTab === next.onCloseTab &&
    previous.onOpenTerminal === next.onOpenTerminal &&
    previous.onOpenFiles === next.onOpenFiles &&
    previous.onActions === next.onActions,
);

function herdTabKey(item: HerdQueueAgent): string {
  return `${item.hostId}:${item.agent.tab_id}`;
}

function herdAgentKey(item: HerdQueueAgent): string {
  return `${item.hostId}:${item.agent.terminal_id}`;
}

function herdAgentLabel(item: HerdQueueAgent): string {
  const { agent } = item;
  if (agent.agent === 'codex') {
    if (item.coreHierarchy?.delegated) return agent.name || agent.terminal_title_stripped || agent.terminal_id;
    if (!item.coreHierarchy && item.tabLabel === agent.terminal_title && agent.terminal_title_stripped) {
      return agent.terminal_title_stripped;
    }
  }
  if (!item.coreHierarchy?.delegated) return item.tabLabel;
  return agent.name || agent.title || agent.terminal_title_stripped || agent.terminal_id;
}
