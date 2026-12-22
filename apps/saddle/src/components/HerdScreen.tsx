import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import BookOpen from 'lucide-react-native/icons/book-open';
import Copy from 'lucide-react-native/icons/copy';
import Focus from 'lucide-react-native/icons/focus';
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
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  withDelay,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';

import { type HerdHostQueue, type HerdQueueAgent } from '@/src/herdQueue';
import {
  LATENCY_HISTORY_WINDOW_MS,
  LATENCY_OUTAGE_GAP_MS,
  type LatencySample,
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
  HERD_TAB_MAX_DRAG,
  herdTabSwipeOffset,
  shouldClaimHerdTabSwipe,
  shouldCloseHerdTabSwipe,
} from '@/src/lib/herdTabSwipeActions';
import { chatAgentForPane } from '@/src/lib/agentChatSession';
import { DEFAULT_SPRING_CONFIG } from '@/src/lib/motion';
import { createWorkspaceAndSelect } from '@/src/lib/herdrCreationFlows';
import { runWithInFlightGuard } from '@/src/lib/inFlightSubmission';
import { terminalFontFamily } from '@/src/lib/terminalFonts';
import { cn } from '@/src/lib/utils';
import { APP_FROSTED_GLASS_SURFACE_PROPS, appGlassBackgroundClassName } from '@/src/lib/appGlass';
import { colorWithAlpha, radii, sessionTabStatusColor, statusColor, useTheme } from '@/src/theme';
import type { AgentInfo, HostProfile, WorkspaceInfo } from '@/src/types';
import type { TabLaunchIntent } from '@/src/lib/herdrCreationFlows';
import { reportBackgroundFailure } from '../services/backgroundOperations';
import { hapticPress, StatusBadge } from './app-ui';
import { AgentActionsPopup } from './AgentActionsPopup';
import { AgentTypeIcon } from './AgentTypeIcon';
import { AppAlertPopup, type AppAlertContent } from './AppAlertPopup';
import { ConfirmationPopup } from './ConfirmationPopup';
import { GlassSurface, useAppGlassEnabled } from './GlassSurface';
import type { LiveSessionRailItem } from './LiveSessionRail';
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
import { WorkspaceRail } from './WorkspaceRail';

const HERD_AGENT_ROW_MIN_HEIGHT = 64;
const HERD_AGENT_LABEL_SEPARATOR = ' · ';
const SEARCH_BAR_SLOT_HEIGHT = 60;

type GroupPos = 'only' | 'first' | 'middle' | 'last';

type FeedItem =
  | { kind: 'section-header'; key: string; title: string; count: number }
  | {
      kind: 'host-header';
      key: string;
      queue: HerdHostQueue;
      latencyMs: number | null;
      latencyHistory: readonly LatencySample[];
    }
  | {
      kind: 'agent';
      key: string;
      item: HerdQueueAgent;
      showHostTag: boolean;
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
  offline?: boolean;
  queues: HerdHostQueue[];
  agents: HerdQueueAgent[];
  sessions: LiveSessionRailItem[];
  selectedHostId: string | null;
  workspaceFilterId: string | null;
  agentCommand: string;
  commandHistory: readonly string[];
  onSelectHost: (hostId: string | null) => void;
  onWorkspaceFilterChange: (hostId: string, workspaceId: string | null) => void;
  onCloseHost: (hostId: string) => void;
  onNewHost: () => void;
  onSelectWorkspace: (hostId: string, workspaceId: string) => void;
  onFocusWorkspace: (hostId: string, workspaceId: string) => Promise<void>;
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
  connectedHostIds?: readonly string[];
  connectingHostIds?: readonly string[];
  latencyMsByHostId?: Readonly<Record<string, number | null>>;
  latencyHistoryByHostId?: Readonly<Record<string, readonly LatencySample[]>>;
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
  offline = false,
  queues,
  agents,
  selectedHostId,
  workspaceFilterId,
  agentCommand,
  commandHistory,
  onWorkspaceFilterChange,
  onNewHost,
  onSelectWorkspace,
  onFocusWorkspace,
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
  connectedHostIds = [],
  connectingHostIds = [],
  latencyMsByHostId = {},
  latencyHistoryByHostId = {},
  onConnectSavedHost,
  onEditHost,
  onOpenBrowser,
  onOpenSettings,
}: Props) {
  const { colors } = useTheme();
  const appGlassEnabled = useAppGlassEnabled();
  const { t } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  const resolvedHostId = selectedHostId;
  const selectedQueue = resolvedHostId
    ? queues.find(queue => queue.id === resolvedHostId)
    : undefined;
  const selectedWorkspaceId = workspaceFilterId;
  const selectedWorkspace = selectedQueue?.workspaces.find(
    workspace => workspace.workspace_id === selectedWorkspaceId,
  );
  const queueAgents = agents;
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const toggleGroup = useCallback((item: HerdQueueAgent) => {
    setCollapsedGroups(current => {
      const next = new Set(current);
      const key = herdAgentKey(item);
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
  const [commandRunnerOpen, setCommandRunnerOpen] = useState(false);
  const [commandRunnerHostId, setCommandRunnerHostId] = useState<string | null>(null);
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
    if (!queue.running || queue.workspaces.length === 0) {
      onOpenSshShell(queue.id);
      return;
    }
    setCommandRunnerHostId(queue.id);
    setTabNameDraft('');
    setCommandDraft(agentCommand.trim());
    setCommandRunnerOpen(true);
  }, [agentCommand, onOpenSshShell]);

  const closeCommandRunner = () => {
    if (workspaceBusy) return;
    setCommandRunnerOpen(false);
    setCommandRunnerHostId(null);
  };

  const runCommand = async () => {
    const tabName = tabNameDraft.trim();
    const command = commandDraft.trim();
    const targetQueue =
      (commandRunnerHostId
        ? queues.find(q => q.id === commandRunnerHostId)
        : undefined) ?? selectedQueue ?? queues[0];
    const targetWorkspace =
      (targetQueue?.id === selectedQueue?.id ? selectedWorkspace : undefined) ??
      targetQueue?.workspaces[0];
    if (!targetQueue || !targetWorkspace || !command) return;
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
    setCommandRunnerOpen(false);
    setCommandRunnerHostId(null);
  };

  const closeTab = useCallback(
    async (item: HerdQueueAgent): Promise<boolean> => {
      const key = `${item.hostId}:${item.agent.tab_id}`;
      setClosingTabKey(key);
      try {
        await onCloseTab(item.hostId, item.agent.tab_id);
        return true;
      } catch (error) {
        showHerdrError(error);
        return false;
      } finally {
        setClosingTabKey(null);
      }
    },
    [onCloseTab, showHerdrError],
  );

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
        item.agent.agent_status === 'working' ||
        item.agent.agent_status === 'blocked'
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

  const selectWorkspace = (workspaceId: string | null) => {
    setWorkspaceEditorMode(null);
    setCommandRunnerOpen(false);
    if (!selectedQueue) return;
    onWorkspaceFilterChange(selectedQueue.id, workspaceId);
    if (workspaceId && !offline) {
      onSelectWorkspace(selectedQueue.id, workspaceId);
      onFocusWorkspace(selectedQueue.id, workspaceId).catch(showHerdrError);
    }
  };

  const openNewWorkspace = () => {
    setWorkspaceName('');
    setWorkspaceCwd('');
    setWorkspaceEditorMode('create');
  };

  const openRenameWorkspace = (workspace: WorkspaceInfo) => {
    if (selectedQueue)
      onWorkspaceFilterChange(selectedQueue.id, workspace.workspace_id);
    setWorkspaceName(workspace.label);
    setWorkspaceCwd('');
    setWorkspaceEditorMode('rename');
  };

  const saveWorkspace = async () => {
    if (!selectedQueue) return;
    const hostId = selectedQueue.id;
    const succeeded =
      workspaceEditorMode === 'create'
        ? await runWorkspaceAction(() =>
            createWorkspaceAndSelect(
              () => onCreateWorkspace(hostId, workspaceName, workspaceCwd),
              workspaceId => onWorkspaceFilterChange(hostId, workspaceId),
              workspaceId => onSelectWorkspace(hostId, workspaceId),
            ).then(() => undefined),
          )
        : selectedWorkspace
          ? await runWorkspaceAction(() =>
              onRenameWorkspace(
                hostId,
                selectedWorkspace.workspace_id,
                workspaceName,
              ),
            )
          : false;
    if (!succeeded) return;
    setWorkspaceEditorMode(null);
    setWorkspaceName('');
    setWorkspaceCwd('');
  };

  const closeWorkspace = async (workspace: WorkspaceInfo) => {
    if (!selectedQueue || offline || !selectedQueue.running || workspaceBusy) return;
    const hostId = selectedQueue.id;
    const succeeded = await runWorkspaceAction(() =>
      onCloseWorkspace(hostId, workspace.workspace_id),
    );
    if (succeeded && workspace.workspace_id === selectedWorkspaceId) {
      onWorkspaceFilterChange(hostId, null);
    }
  };

  const openSpace = () => {
    if (!selectedQueue || !selectedWorkspace) return;
    onOpenSpace(selectedQueue.id, selectedWorkspace.workspace_id).catch(
      showHerdrError,
    );
  };

  const connectedHostIdSet = useMemo(() => {
    const ids = new Set<string>(connectedHostIds);
    for (const q of queues) ids.add(q.id);
    return ids;
  }, [connectedHostIds, queues]);
  const connectingHostIdSet = useMemo(() => new Set(connectingHostIds), [connectingHostIds]);

  const visibleSorted = useMemo(
    () =>
      queueAgents.filter(
        item =>
          closingTabKey !== `${item.hostId}:${item.agent.tab_id}` &&
          (normalizedSearch || !item.coreHierarchy?.ancestors.some(terminal =>
            collapsedGroups.has(`${item.hostId}:${terminal}`))) &&
          (!normalizedSearch ||
            [item.tabLabel, item.workspaceLabel, item.hostLabel, item.agent.cwd, item.agent.foreground_cwd,
              ...(item.coreHierarchy ? [herdAgentLabel(item), item.agent.terminal_id] : []),
            ].some(
              value => value?.toLowerCase().includes(normalizedSearch),
            )),
      ),
    [closingTabKey, collapsedGroups, normalizedSearch, queueAgents],
  );

  const disconnectedHosts = useMemo(
    () =>
      savedHosts.filter(
        host =>
          !connectedHostIdSet.has(host.id) &&
          (!normalizedSearch ||
            [host.name, host.host, host.username].some(value =>
              value?.toLowerCase().includes(normalizedSearch),
            )),
      ),
    [connectedHostIdSet, normalizedSearch, savedHosts],
  );

  const blockedCount = useMemo(
    () => visibleSorted.filter(item => item.agent.agent_status === 'blocked').length,
    [visibleSorted],
  );

  // A Core hierarchy needs attention as a whole when any member is blocked, so
  // delegated children stay beneath their parent instead of being split off.
  const attentionGroups = useMemo(
    () => new Set(
      queueAgents
        .filter(item => item.agent.agent_status === 'blocked')
        .map(herdAttentionGroupKey),
    ),
    [queueAgents],
  );

  const feedItems = useMemo<FeedItem[]>(() => {
    const items: FeedItem[] = [];
    const posOf = (index: number, total: number): GroupPos =>
      total === 1 ? 'only' : index === 0 ? 'first' : index === total - 1 ? 'last' : 'middle';

    const blockedAgents = visibleSorted.filter(item =>
      attentionGroups.has(herdAttentionGroupKey(item)),
    );
    if (blockedAgents.length > 0) {
      items.push({
        kind: 'section-header',
        key: 'sec:blocked',
        title: 'Needs attention',
        count: blockedAgents.filter(item => item.agent.agent_status === 'blocked').length,
      });
      blockedAgents.forEach((item, idx) => {
        items.push({
          kind: 'agent',
          key: `blocked:${herdAgentKey(item)}`,
          item,
          showHostTag: true,
          position: posOf(idx, blockedAgents.length),
        });
      });
    }

    for (const queue of queues) {
      const allHostAgents = visibleSorted.filter(item => item.hostId === queue.id);
      const nonBlocked = allHostAgents.filter(
        item => !attentionGroups.has(herdAttentionGroupKey(item)),
      );
      if (nonBlocked.length === 0 && normalizedSearch) continue;
      items.push({
        kind: 'host-header',
        key: `host:${queue.id}`,
        queue,
        latencyMs: latencyMsByHostId[queue.id] ?? null,
        latencyHistory: latencyHistoryByHostId[queue.id] ?? [],
      });
      nonBlocked.forEach((item, idx) => {
        items.push({
          kind: 'agent',
          key: `agent:${herdAgentKey(item)}`,
          item,
          showHostTag: false,
          position: posOf(idx, nonBlocked.length),
        });
      });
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
          connecting: connectingHostIdSet.has(host.id),
          position: posOf(idx, disconnectedHosts.length),
        });
      });
    }

    return items;
  }, [
    attentionGroups,
    connectingHostIdSet,
    disconnectedHosts,
    latencyHistoryByHostId,
    latencyMsByHostId,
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
          ? 'sec:blocked'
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
      if (item.kind === 'host-header') {
        return (
          <View className="mt-3.5 mb-1.5 flex-row items-center justify-between px-1">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <Text className="text-[12.5px] font-semibold" numberOfLines={1}>
                {item.queue.label}
              </Text>
              {item.latencyMs !== null ? (
                <Text className="font-mono text-[11px] text-muted-foreground">
                  {item.latencyMs}ms
                </Text>
              ) : null}
            </View>
            <View className="flex-row items-center gap-2">
              <LatencySparkline
                samples={item.latencyHistory}
                fallbackLatencyMs={item.latencyMs}
              />
              <Pressable
                accessibilityLabel={`New session on ${item.queue.label}`}
                accessibilityRole="button"
                className="size-7 items-center justify-center rounded-full"
                onPress={hapticPress(() => openCommandRunnerForHost(item.queue))}
              >
                <Icon as={Plus} size={15} color={colors.textSecondary} />
              </Pressable>
            </View>
          </View>
        );
      }
      if (item.kind === 'offline-host') {
        const radiusStyle = groupedLozengeRadius(item.position);
        const borderStyle = groupedLozengeBorder(item.position, colors.divider);
        return (
          <Pressable
            accessibilityLabel={`Connect to ${item.host.name}`}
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
            <View className="min-w-0 flex-1 pr-2">
              <Text className="text-[14px] font-medium" numberOfLines={1}>
                {item.host.name}
              </Text>
              <Text
                className="mt-0.5 font-mono text-[11.5px] text-muted-foreground"
                numberOfLines={1}
              >
                {`${item.host.username}@${item.host.host}`}
              </Text>
            </View>
            <View
              className="rounded-full px-3 py-1.5"
              style={{ backgroundColor: colors.surfaceRaised }}
            >
              {item.connecting ? (
                <ActivityIndicator size="small" color={colors.text} />
              ) : (
                <Text className="text-[12px] font-medium">Connect</Text>
              )}
            </View>
          </Pressable>
        );
      }
      return (
        <AnimationVisibilityProvider
          enabled={viewableKeys.has(herdAgentKey(item.item))}
        >
          <AgentRow
            client={getClient?.(item.item.hostId)}
            collapsed={collapsedGroups.has(herdAgentKey(item.item))}
            onToggleGroup={toggleGroup}
            item={item.item}
            position={item.position}
            preference={item.item.control}
            showHostTag={item.showHostTag}
            onOpenTerminal={onOpenTerminal}
            onOpenFiles={onOpenFiles}
            readOnly={offline}
            closing={
              closingTabKey === `${item.item.hostId}:${item.item.agent.tab_id}`
            }
            onCloseTab={closeTab}
            busy={agentActionKey === herdAgentKey(item.item)}
            actionPending={agentActionKey !== null}
            onActions={setAgentMenuTarget}
          />
        </AnimationVisibilityProvider>
      );
    },
    [
      agentActionKey,
      closeTab,
      closingTabKey,
      collapsedGroups,
      colors,
      getClient,
      offline,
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
                accessibilityLabel={t('nav.more')}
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

      {selectedQueue ? (
        <WorkspaceRail
          key={selectedQueue.id}
          workspaces={selectedQueue.workspaces}
          selectedWorkspaceId={selectedWorkspaceId}
          busy={workspaceBusy || !selectedQueue.running}
          readOnly={offline}
          onSelect={selectWorkspace}
          onNew={openNewWorkspace}
          onRename={openRenameWorkspace}
          onClose={closeWorkspace}
        />
      ) : null}
      {!offline && selectedQueue?.running && selectedWorkspace ? (
        <View className="flex-row justify-end gap-2 px-4 pt-2">
          <Button
            accessibilityLabel={t('herd.runCommand')}
            className="h-9 rounded-full px-4"
            disabled={workspaceBusy}
            size="sm"
            style={{ backgroundColor: colors.surfaceContainer }}
            variant="ghost"
            onPress={hapticPress(() => openCommandRunnerForHost(selectedQueue))}
          >
            <Icon as={Play} size={15} color={colors.textSecondary} />
            <Text className="text-[12px] font-medium">{t('herd.run')}</Text>
          </Button>
          <Button
            accessibilityLabel={t('herd.openSpace')}
            className="h-9 rounded-full px-4"
            disabled={workspaceBusy}
            size="sm"
            style={{ backgroundColor: colors.surfaceContainer }}
            variant="ghost"
            onPress={hapticPress(openSpace)}
          >
            <Icon as={SquareTerminal} size={15} color={colors.textSecondary} />
            <Text className="text-[12px] font-medium">{t('herd.open')}</Text>
          </Button>
        </View>
      ) : null}

      <FlatList
        ref={flatListRef}
        className="flex-1"
        contentContainerClassName="px-4"
        contentContainerStyle={{
          paddingBottom: Math.max(bottom, 16) + 92,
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
        data={selectedQueue && !selectedQueue.running ? [] : feedItems}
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
            {selectedQueue ? (
              <HerdHostSetup
                key={selectedQueue.id}
                queue={selectedQueue}
                progress={herdrInstallations[selectedQueue.id]}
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
          selectedQueue?.running === false ? undefined : (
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
                  : selectedWorkspace
                    ? t('herd.noAgentsWorkspace', {
                        workspace:
                          selectedWorkspace.label ||
                          selectedWorkspace.workspace_id,
                      })
                    : offline
                      ? t('cachedHost.empty')
                      : selectedQueue
                        ? t('herd.noAgentsHost', { host: selectedQueue.label })
                        : t('herd.noAgentsMerged')}
              </Text>
            </View>
          )
        }
      />

      {/* M3 Extended FAB (+ New) */}
      <Pressable
        accessibilityLabel={t('hosts.add')}
        accessibilityRole="button"
        className="absolute right-4 flex-row items-center gap-2 rounded-2xl px-4 py-3.5"
        style={{
          bottom: Math.max(bottom, 16) + 12,
          backgroundColor: colors.primary,
          elevation: 4,
        }}
        onPress={hapticPress(onNewHost)}
      >
        <Icon as={Plus} size={18} color={colors.onPrimary} />
        <Text
          className="text-[14px] font-medium"
          style={{ color: colors.onPrimary }}
        >
          New
        </Text>
      </Pressable>
      <Modal
        animationType="fade"
        onRequestClose={closeCommandRunner}
        statusBarTranslucent
        transparent
        visible={commandRunnerOpen}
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
                <Icon as={Play} size={18} />
              </View>
              <View className="min-w-0 flex-1 px-3">
                <Text className="text-[17px] font-bold">
                  {t('herd.runCommand')}
                </Text>
                <Text className="text-[11px] text-muted-foreground">
                  {t('herd.runCommandCopy')}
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

            <View
              collapsable={false}
              className={cn('relative z-10 gap-2', appGlassBackgroundClassName(appGlassEnabled))}
            >
              <Input
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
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
                  disabled={workspaceBusy || !commandDraft.trim()}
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
          </GlassSurface>
        </KeyboardAvoidingView>
      </Modal>
      <ResourceEditorSheet
        busy={workspaceBusy}
        context={selectedQueue?.label}
        icon={Layers3}
        onClose={() => setWorkspaceEditorMode(null)}
        onSave={saveWorkspace}
        title={
          workspaceEditorMode === 'rename'
            ? t('herd.renameSpace')
            : t('rail.newWorkspace')
        }
        visible={workspaceEditorMode !== null && Boolean(selectedQueue)}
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
        visible={!!menuItem && !offline}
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
        visible={copyTarget !== null && !offline}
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
      <ConfirmationPopup
        visible={restartTarget !== null}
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
    collapsed,
    onToggleGroup,
    preference,
    showHostTag,
    closing,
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
    collapsed: boolean;
    onToggleGroup: (item: HerdQueueAgent) => void;
    preference?: AgentControlView;
    showHostTag: boolean;
    closing: boolean;
    readOnly: boolean;
    onCloseTab: (item: HerdQueueAgent) => Promise<boolean>;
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
    const rowHeight = useSharedValue<number | undefined>(undefined);
    const restingHeightRef = useRef(HERD_AGENT_ROW_MIN_HEIGHT);
    const rowWidthRef = useRef(0);
    const committingRef = useRef(false);
    const delegated = item.coreHierarchy?.delegated ?? false;
    const gestureDisabledRef = useRef(readOnly || closing || actionPending || delegated);
    gestureDisabledRef.current = readOnly || closing || actionPending || delegated;
    const agentLabel =
      agent.agent_session?.agent.trim() || agent.agent?.trim();
    const hasChatSession = Boolean(
      chatAgentForPane(agent) &&
      (preference?.sessionId?.trim() || agent.chat?.identityAvailable),
    );
    const isBlocked = agent.agent_status === 'blocked';
    const rawState = busy
      ? t('herd.applyingAgentAction')
      : agent.state_labels?.[agent.agent_status] || agent.agent_status;
    const stateLabel =
      rawState.length > 0
        ? rawState.charAt(0).toUpperCase() + rawState.slice(1)
        : rawState;
    const tone = agent.agent_status === 'idle'
      ? sessionTabStatusColor(agent.agent_status, item.terminalStatus, colors)
      : statusColor(agent.agent_status, colors);
    const spaceName =
      item.workspaceLabel ||
      (agent.foreground_cwd || agent.cwd || '').split('/').filter(Boolean).pop() ||
      t('herd.untitledTask');
    const radiusStyle = groupedLozengeRadius(position);
    const borderStyle = groupedLozengeBorder(
      position,
      isBlocked ? colorWithAlpha(colors.blocked, '33') : colors.divider,
    );

    const rowStyle = useAnimatedStyle(() => ({ height: rowHeight.value }));
    const contentStyle = useAnimatedStyle(() => ({
      transform: [{ translateX: translateX.value }],
    }));
    const actionRevealStyle = useAnimatedStyle(() => ({
      width: Math.max(0, -translateX.value),
      opacity: translateX.value < 0 ? 1 : 0,
    }));

    useEffect(
      () => () => {
        cancelAnimation(translateX);
        cancelAnimation(rowHeight);
      },
      [rowHeight, translateX],
    );

    const restore = () => {
      translateX.value = withSpring(0, DEFAULT_SPRING_CONFIG);
    };

    const finishClose = async (finished: boolean) => {
      if (finished && (await onCloseTab(item))) return;
      committingRef.current = false;
      rowHeight.value = undefined;
      restore();
    };

    const commitClose = hapticPress(() => {
      if (gestureDisabledRef.current || committingRef.current) return;
      committingRef.current = true;
      translateX.value = withTiming(
        -Math.max(rowWidthRef.current, HERD_TAB_MAX_DRAG),
        {
          duration: 180,
          easing: Easing.out(Easing.cubic),
        },
      );
      rowHeight.value = restingHeightRef.current;
      rowHeight.value = withDelay(
        50,
        withTiming(
          0,
          {
            duration: 150,
            easing: Easing.inOut(Easing.quad),
          },
          finished => {
            scheduleOnRN(finishClose, Boolean(finished));
          },
        ),
      );
    });

    const panResponder = useRef(
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_event, gesture) =>
          !gestureDisabledRef.current &&
          !committingRef.current &&
          shouldClaimHerdTabSwipe(gesture.dx, gesture.dy),
        onPanResponderGrant: () => {
          cancelAnimation(translateX);
          cancelAnimation(rowHeight);
        },
        onPanResponderMove: (_event, gesture) => {
          translateX.value = herdTabSwipeOffset(gesture.dx);
        },
        onPanResponderRelease: (_event, gesture) => {
          if (shouldCloseHerdTabSwipe(gesture.dx, gesture.vx)) commitClose();
          else restore();
        },
        onPanResponderTerminate: () => {
          if (!committingRef.current) restore();
        },
        onPanResponderTerminationRequest: () => false,
      }),
    ).current;

    return (
      <Animated.View
        className="overflow-hidden"
        style={[
          radiusStyle,
          rowStyle,
          {
            marginLeft: item.coreHierarchy
              ? Math.min(item.coreHierarchy.depth, 3) * 12
              : 0,
          },
        ]}
      >
        <View
          className="relative overflow-hidden"
          style={radiusStyle}
          onLayout={event => {
            const { height, width } = event.nativeEvent.layout;
            rowWidthRef.current = width;
            if (!committingRef.current) {
              restingHeightRef.current = Math.max(
                HERD_AGENT_ROW_MIN_HEIGHT,
                height,
              );
            }
          }}
        >
          <Animated.View
            className="absolute inset-y-0 right-0 overflow-hidden bg-destructive"
            style={actionRevealStyle}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <View
              className="absolute inset-y-0 right-0 items-end justify-center pr-7"
              style={{ width: HERD_TAB_MAX_DRAG }}
            >
              <Icon as={X} className="text-destructive-foreground" size={20} />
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
                      ...(!delegated ? [{
                        name: 'close-tab',
                        label: t('session.closeTab', { tab: item.tabLabel }),
                      }] : []),
                      ...(item.coreHierarchy?.descendantCount ? [{ name: 'toggle-agent-children', label: t('herd.toggleChildren') }] : []),
                    ]
              }
              accessibilityLabel={
                t('herd.openAgentTerminal', {
                  agent: rowLabel,
                  host: item.hostLabel,
                }) +
                `, ${stateLabel}` +
                (agent.focused ? `, ${t('herd.focused')}` : '')
              }
              accessibilityRole="button"
              className="min-h-[62px] w-full flex-row items-center gap-2.5 px-3.5 py-2.5"
              disabled={closing}
              onAccessibilityAction={event => {
                if (readOnly || closing || actionPending) return;
                if (event.nativeEvent.actionName === 'agent-actions') {
                  onActions(item);
                } else if (event.nativeEvent.actionName === 'open-files') {
                  onOpenFiles(item.hostId, agent);
                } else if (event.nativeEvent.actionName === 'close-tab') {
                  if (!delegated) commitClose();
                } else if (event.nativeEvent.actionName === 'toggle-agent-children') {
                  onToggleGroup(item);
                }
              }}
              onPress={hapticPress(() => onOpenTerminal(item.hostId, agent))}
              onLongPress={
                readOnly || actionPending
                  ? undefined
                  : hapticPress(() => onActions(item))
              }
            >
              {item.coreHierarchy?.descendantCount ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('herd.toggleChildren')}
                  accessibilityState={{ expanded: !collapsed }}
                  className="p-1"
                  onPress={event => { event.stopPropagation(); onToggleGroup(item); }}
                >
                  <Icon as={ChevronRight} size={15} style={{ transform: [{ rotate: collapsed ? '0deg' : '90deg' }] }} />
                </Pressable>
              ) : null}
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
                  {item.coreHierarchy?.descendantCount ? (
                    <StatusBadge
                      status={item.coreHierarchy.groupStatus}
                      label={t('herd.childCount', { count: item.coreHierarchy.descendantCount })}
                    />
                  ) : null}
                  {item.corePinned ? (
                    <Icon as={Pin} size={13} color={colors.textTertiary} />
                  ) : null}
                  {agent.focused ? (
                    <Icon as={Focus} size={13} color={colors.textTertiary} />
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
                  {showHostTag ? (
                    <View
                      className="rounded px-1.5 py-0.5"
                      style={{
                        backgroundColor: isBlocked
                          ? colorWithAlpha(colors.blocked, '22')
                          : colors.surfaceRaised,
                      }}
                    >
                      <Text
                        className="font-mono text-[10.5px] leading-[13px]"
                        style={{
                          color: isBlocked ? colors.blocked : colors.textSecondary,
                        }}
                        numberOfLines={1}
                      >
                        {item.hostLabel}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {conversationTitle ? (
                  <Text
                    className="mt-0.5 text-[11px] leading-[15px] text-muted-foreground"
                    numberOfLines={1}
                  >
                    {conversationTitle}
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
      </Animated.View>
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
    previous.collapsed === next.collapsed &&
    previous.onToggleGroup === next.onToggleGroup &&
    previous.showHostTag === next.showHostTag &&
    previous.closing === next.closing &&
    previous.readOnly === next.readOnly &&
    previous.busy === next.busy &&
    previous.actionPending === next.actionPending &&
    previous.onCloseTab === next.onCloseTab &&
    previous.onOpenTerminal === next.onOpenTerminal &&
    previous.onOpenFiles === next.onOpenFiles &&
    previous.onActions === next.onActions,
);

function herdAgentKey(item: HerdQueueAgent): string {
  return `${item.hostId}:${item.agent.terminal_id}`;
}

function herdAttentionGroupKey(item: HerdQueueAgent): string {
  return `${item.hostId}:${item.coreHierarchy?.ancestors[0] ?? item.agent.terminal_id}`;
}

function herdAgentLabel(item: HerdQueueAgent): string {
  return item.coreHierarchy?.delegated
    ? item.agent.name || item.agent.title || item.agent.terminal_title_stripped || item.agent.terminal_id
    : item.tabLabel;
}
