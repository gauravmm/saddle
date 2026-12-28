import WifiOff from 'lucide-react-native/icons/wifi-off';
import Globe2 from 'lucide-react-native/icons/globe';
import ChevronRight from 'lucide-react-native/icons/chevron-right';
import Plus from 'lucide-react-native/icons/plus';
import Trash from 'lucide-react-native/icons/trash-2';
import Pin from 'lucide-react-native/icons/pin';
import Search from 'lucide-react-native/icons/search';
import SettingsIcon from 'lucide-react-native/icons/settings';
import Sparkles from 'lucide-react-native/icons/sparkles';
import TerminalIcon from 'lucide-react-native/icons/terminal';
import X from 'lucide-react-native/icons/x';
import { type ReactNode, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  FlatList,
  PanResponder,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type AccessibilityActionEvent,
  useWindowDimensions,
  type FlatListInstance,
  type ListRenderItemInfo,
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

import { herdMachineId, launcherQueue, type HerdHostQueue, type HerdQueueAgent } from '@/src/herdQueue';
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
import { useCachedRemoteGitState } from '@/src/hooks/useCachedRemoteGitState';
import type { HerdrClient } from '@/src/services/HerdrClient';
import { useCommittedCallbacks } from '@/src/hooks/useCommittedCallbacks';
import { ANIMATION_VIEWABILITY_CONFIG, useViewableKeys } from '@/src/hooks/useViewableKeys';
import { AnimationVisibilityProvider } from '@/src/lib/animationVisibility';
import {
  herdTabSwipeOffset,
  shouldClaimHerdTabSwipe,
  shouldRevealHerdTabAction,
} from '@/src/lib/herdTabSwipeActions';
import { paneDisplayStatus } from '@/src/lib/paneStatus';
import { DEFAULT_SPRING_CONFIG } from '@/src/lib/motion';
import { runWithInFlightGuard } from '@/src/lib/inFlightSubmission';
import { colorWithAlpha, radii, sessionTabStatusColor, statusColor, useTheme } from '@/src/theme';
import type { AgentInfo, HostProfile } from '@/src/types';
import { herdSpaces, herdStatus } from '../lib/herdSpaces';
import { SessionLauncher } from './SessionLauncher';
import { agentKinds, agentNames, type LauncherChoice, type LauncherRemote } from '../services/sessionLauncher';
import { useAppFontScale } from '../hooks/useAppFontScale';
import { feedTargetHeight, listStyles } from '../lib/listStyles';
import { MachineIcon } from './MachineIcon';
import { hapticPress } from './app-ui';
import { agentActionState, AgentActionsPopup } from './AgentActionsPopup';
import { AgentTypeIcon } from './AgentTypeIcon';
import { AppAlertPopup, type AppAlertContent } from './AppAlertPopup';
import { ConfirmationPopup } from './ConfirmationPopup';
import {
  ResourceEditorField,
  ResourceEditorSheet,
} from './ResourceEditorSheet';
import { Icon } from './ui/icon';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Text } from './ui/text';
import type { RuntimeHerdrSetup } from 'react-native-saddle-ssh';
import type { HerdrInstallProgress } from '../hooks/useHerdrInstallation';
import { HerdHostSetup } from './HerdHostSetup';

const HERD_AGENT_LABEL_SEPARATOR = ' · ';
const SEARCH_BAR_SLOT_HEIGHT = 60;
const TUCK_RETRY_MS = 50;
const TUCK_ATTEMPTS = 40;
const TARGET_HEIGHT = feedTargetHeight(Platform.OS);
const CARD_GAP = 8;
const MACHINE_GAP = 16;

type GroupPos = 'only' | 'first' | 'middle' | 'last';
type PaneLayout = 'single' | 'grouped' | 'pinned';

type MachineHeader = { kind: 'host-header'; key: string; label: string } & (
  | { queue: HerdHostQueue; host?: HostProfile }
  | { queue?: undefined; host: HostProfile }
);

// Native queues rank by attention and connectivity. Saved profiles rank by recency.
// Merge before sorting so even a machine without a cached session keeps its place.
function herdMachines(queues: readonly HerdHostQueue[], savedHosts: readonly HostProfile[]): MachineHeader[] {
  const profiles = new Map(savedHosts.map(host => [host.id, host]));
  const listed = new Set<string>();
  const machines: MachineHeader[] = queues.map(queue => {
    const id = queue.profileId ?? queue.id;
    listed.add(id);
    return { kind: 'host-header', key: `host:${queue.id}`, label: queue.label, queue, host: profiles.get(id) };
  });
  for (const host of savedHosts) {
    if (!listed.has(host.id)) {
      machines.push({ kind: 'host-header', key: `offline:${host.id}`, label: host.name || host.host, host });
    }
  }
  const created = (machine: MachineHeader) => {
    const time = Date.parse(machine.host?.createdAt ?? '');
    return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER;
  };
  const profileId = ({ host, queue }: MachineHeader) => queue ? queue.profileId ?? queue.id : host.id;
  return machines.sort((a, b) => created(a) - created(b)
    || profileId(a).localeCompare(profileId(b)) || a.key.localeCompare(b.key));
}

type FeedItem =
  | { kind: 'space'; key: string; offline: boolean; host: string; title: string; hostId: string; spaceId: string; editable: boolean; count: number; blocked: number; done: number; expanded: boolean }
  | { kind: 'empty'; key: string }
  | MachineHeader
  | {
      kind: 'agent';
      key: string;
      item: HerdQueueAgent;
      position: GroupPos;
      layout: PaneLayout;
      editable?: boolean;
    };

interface Props {
  sidebarWidth?: number;
  selectedHostId?: string;
  selectedPaneId?: string;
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
  getLauncherRemote?: (id: string) => LauncherRemote | undefined;
  onAddPane: (hostId: string, workspaceId: string, choice: LauncherChoice) => Promise<void>;
  onCloseSpace: (hostId: string, workspaceId: string) => Promise<void>;
  onRenameSpace: (hostId: string, workspaceId: string, label: string) => Promise<void>;
  onCreateWorkspace: (hostId: string, cwd: string, choice: LauncherChoice) => Promise<void>;
  onCloseTab: (hostId: string, tabId: string) => Promise<void>;
  onRefresh: () => Promise<void>;
  onOpenTerminal: (hostId: string, agent: AgentInfo, logicalTerminalId?: string) => void;
  onOpenFiles: (hostId: string, agent: AgentInfo) => void;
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
  sidebarWidth,
  selectedHostId,
  selectedPaneId,
  getClient,
  onSetAgentPinned,
  onMarkAgentUnread,
  onRestartAgent,
  onCopyAgent,
  queues,
  agents,
  agentCommand,
  getLauncherRemote,
  onAddPane,
  onCloseSpace,
  onRenameSpace,
  onCreateWorkspace,
  onCloseTab,
  onRefresh,
  onOpenTerminal,
  onOpenFiles,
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
  const { t } = useTranslation();
  const { bottom } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const scale = fontScale * useAppFontScale();
  const stackHeader = sidebarWidth ? sidebarWidth < 260 * scale : scale > 1.25 && width < 360 * scale;
  const compactTimer = !stackHeader && (sidebarWidth ?? width) < 360 * scale;
  const lineHeight = Math.max(TARGET_HEIGHT, Math.ceil(24 * scale + 4));
  const headerHeight = stackHeader ? lineHeight * 2 : lineHeight;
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
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const normalizedSearch = searchQuery.trim().toLowerCase();
  const flatListRef = useRef<FlatListInstance | null>(null);
  const [listViewportHeight, setListViewportHeight] = useState(0);
  const contentHeightRef = useRef(0);
  // Growing the viewport clamps the scroll offset, so tuck the search bar
  // again for each viewport height until the user moves the list.
  const tuckedViewportRef = useRef(0);
  const feedMovedRef = useRef(false);
  const searchFocusedRef = useRef(false);
  // Where the list really is: only iOS starts at the fold, through contentOffset.
  const scrollOffsetRef = useRef(Platform.OS === 'ios' ? SEARCH_BAR_SLOT_HEIGHT : 0);
  const tuckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snapFoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
  const [spaceAction, setSpaceAction] = useState<
    { hostId: string; spaceId?: string; kind: 'launch' | 'pick' } |
    { hostId: string; spaceId: string; kind: 'edit'; draft: string; closing?: boolean }
  >();
  const onlineIds = useMemo(() => new Set(queues.filter(queue => queue.connected).map(queue => queue.id)), [queues]);
  const targetQueue = useMemo(() => {
    const queue = queues.find(item => item.id === spaceAction?.hostId && item.connected && item.running);
    return queue && launcherQueue(queue, agents);
  }, [agents, queues, spaceAction?.hostId]);
  const targetSpace = targetQueue?.workspaces.find(space => space.workspace_id === spaceAction?.spaceId);
  const validTarget = !!targetQueue && (spaceAction?.spaceId === undefined || !!targetSpace);
  useEffect(() => {
    if (!validTarget) setSpaceAction(undefined);
  }, [validTarget]);

  const workspaceActionInFlight = useRef(false);

  useEffect(
    () => () => {
      if (tuckTimerRef.current) clearTimeout(tuckTimerRef.current);
      if (snapFoldTimerRef.current) clearTimeout(snapFoldTimerRef.current);
      if (scrollRetryTimerRef.current) clearTimeout(scrollRetryTimerRef.current);
    },
    [],
  );

  const tuckSearchAboveFoldIfReady = useCallback(
    (viewportHeight: number, contentHeight: number) => {
      if (
        feedMovedRef.current ||
        viewportHeight <= 0 ||
        tuckedViewportRef.current === viewportHeight ||
        contentHeight < viewportHeight + SEARCH_BAR_SLOT_HEIGHT ||
        searchQuery.length > 0 ||
        searchFocusedRef.current
      ) {
        return;
      }
      tuckedViewportRef.current = viewportHeight;
      if (tuckTimerRef.current) clearTimeout(tuckTimerRef.current);
      // Android can run the scroll before it mounts the taller content, and
      // then stays at the top. Repeat it until the list reports that it moved.
      const tuck = (attemptsLeft: number) => {
        tuckTimerRef.current = null;
        if (feedMovedRef.current) return;
        flatListRef.current?.scrollToOffset({
          offset: SEARCH_BAR_SLOT_HEIGHT,
          animated: false,
        });
        if (attemptsLeft <= 1) return;
        tuckTimerRef.current = setTimeout(() => {
          tuckTimerRef.current = null;
          // Pixel rounding can land just short of the fold.
          if (scrollOffsetRef.current < SEARCH_BAR_SLOT_HEIGHT - 1) tuck(attemptsLeft - 1);
        }, TUCK_RETRY_MS);
      };
      tuck(TUCK_ATTEMPTS);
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

  const openLauncher = useCallback((queue: HerdHostQueue) => {
    if (!queue.connected) return;
    if (!queue.running || (!queue.herdrEnabled && queue.workspaces.length === 0)) {
      onOpenSshShell(queue.id);
      return;
    }
    setSpaceAction({ kind: 'pick', hostId: queue.id });
  }, [onOpenSshShell]);

  const submitSpaceAction = async (submit: () => Promise<void>) => {
    if (!validTarget) return;
    await runWithInFlightGuard(workspaceActionInFlight, async () => {
      setWorkspaceBusy(true);
      try {
        await submit();
      } catch (error) {
        showHerdrError(error);
      } finally {
        setWorkspaceBusy(false);
        setSpaceAction(current => current === spaceAction ? undefined : current);
      }
    });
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
    ? agents.find(item => herdPaneKey(item) === herdPaneKey(closeTarget) &&
        herdTabKey(item) === herdTabKey(closeTarget) && !item.coreHierarchy?.delegated)
    : null;
  useEffect(() => {
    if (closeTarget && !pendingClose) setCloseTarget(null);
  }, [closeTarget, pendingClose]);

  const runAgentAction = useCallback(
    async (item: HerdQueueAgent, action: () => Promise<void>) => {
      try {
        return await runWithInFlightGuard(agentActionInFlight, async () => {
          setAgentActionKey(herdPaneKey(item));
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

  const machines = useMemo(() => herdMachines(queues, savedHosts), [queues, savedHosts]);

  const visibleRows = useMemo(
    () =>
      agents.filter(
        item =>
          closingTabKey !== herdTabKey(item) &&
          (!normalizedSearch ||
            [item.tabLabel, item.workspaceLabel, item.hostLabel, item.agent.cwd, item.agent.foreground_cwd,
              herdAgentLabel(item), item.agent.terminal_id, item.paneLabel,
              item.corePinned ? `${item.hostLabel}:${herdSpaceName(item) ?? ''}` : undefined,
            ].some(
              value => value?.toLowerCase().includes(normalizedSearch),
            )),
      ),
    [closingTabKey, normalizedSearch, agents],
  );

  const blockedCount = useMemo(() => {
    const waiting = new Set<string>();
    for (const row of visibleRows) {
      if (!onlineIds.has(row.hostId) || herdStatus(row) !== 'blocked') continue;
      waiting.add(row.logicalTerminalId || JSON.stringify([row.hostId, row.agent.terminal_id]));
    }
    return waiting.size;
  }, [onlineIds, visibleRows]);

  const feedItems = useMemo<FeedItem[]>(() => {
    const items: FeedItem[] = [];
    const pinned: { item: HerdQueueAgent; editable: boolean }[] = [];
    const posOf = (index: number, total: number): GroupPos =>
      total === 1 ? 'only' : index === 0 ? 'first' : index === total - 1 ? 'last' : 'middle';

    for (const machine of machines) {
      const { queue, host } = machine;
      if (!queue) {
        if (!normalizedSearch || [host.name, host.host, host.username].some(value =>
          value?.toLowerCase().includes(normalizedSearch))) items.push(machine);
        continue;
      }
      const windows = visibleRows.filter(item => herdMachineId(item) === queue.id);
      if (!windows.length && normalizedSearch) continue;
      items.push(machine);
      // A forwarded pane belongs under its owner, but its workspace and tab
      // IDs are only meaningful in the transport's snapshot.
      const groups = [...new Set(windows.map(row => row.hostId))].flatMap(id => {
        const source = queues.find(candidate => candidate.id === id);
        return source ? herdSpaces(source, windows, agents) : [];
      });
      const singles = groups.filter(group => group.count === 1);
      const editable = (group: typeof groups[number]) => !group.items[0].route && queue.connected &&
        queue.running && queue.workspaces.some(space => space.workspace_id === group.id);
      // Collect shortcuts before folding spaces, without adding to pane counts.
      for (const group of groups) {
        for (const item of group.items) {
          if (item.corePinned) pinned.push({ item, editable: group.count === 1 && editable(group) });
        }
      }
      singles.forEach((group, idx) => {
        const item = group.items[0];
        items.push({
          kind: 'agent', key: `agent:${herdPaneKey(item)}`, item, layout: 'single',
          editable: editable(group), position: posOf(idx, singles.length),
        });
      });
      if (!groups.length && queue.connected && queue.running) {
        items.push({ kind: 'empty', key: `empty-host:${queue.id}` });
      }
      for (const group of groups) {
        if (group.count === 1) continue;
        const transport = group.items[0].hostId;
        const key = JSON.stringify([queue.id, transport, group.id]);
        const expanded = !!normalizedSearch || !collapsedGroups.has(key);
        items.push({
          kind: 'space', key, expanded, offline: !onlineIds.has(transport), host: queue.label,
          spaceId: group.id, hostId: queue.id, title: group.label, count: group.count,
          editable: editable(group),
          blocked: group.blocked, done: group.done,
        });
        if (!expanded) continue;
        group.items.forEach((item, idx) => {
          items.push({
            kind: 'agent',
            key: `agent:${herdPaneKey(item)}`,
            item,
            layout: 'grouped',
            position: posOf(idx, group.items.length),
          });
        });
      }
    }

    if (!pinned.length) return items;
    const shortcuts = pinned.map(({ item, editable }, idx): FeedItem => ({
      kind: 'agent', key: `pinned:${herdPaneKey(item)}`, item, layout: 'pinned',
      editable, position: posOf(idx, pinned.length),
    }));
    return [...shortcuts, ...items];
  }, [
    agents,
    collapsedGroups,
    machines,
    normalizedSearch,
    onlineIds,
    queues,
    visibleRows,
  ]);

  // FlatList counts the search/setup header as child zero.
  const stickyHeaderIndices = useMemo(
    () => feedItems.flatMap((item, index) =>
      item.kind === 'host-header' ? [index + 1] : []),
    [feedItems],
  );

  // A machine and its panes share the same sticky inset. Only the first
  // machine can follow pinned shortcuts instead of another machine.
  const machineGap = useCallback((index: number) => {
    const [first, second] = stickyHeaderIndices;
    if (second !== undefined && index + 1 >= second) return MACHINE_GAP;
    return first > 1 ? CARD_GAP : 0;
  }, [stickyHeaderIndices]);

  const scrollToFeedIndex = useCallback((index: number) => {
    const target = feedItems[index];
    const gap = machineGap(index);
    feedMovedRef.current = true;
    flatListRef.current?.scrollToIndex({
      index,
      animated: true,
      // Keep the target visible below the sticky server header.
      viewOffset: target?.kind === 'agent' && target.layout !== 'pinned'
        ? headerHeight + gap : 0,
    });
  }, [feedItems, headerHeight, machineGap]);

  const [revealBlocked, setRevealBlocked] = useState(false);
  useEffect(() => {
    if (!revealBlocked) return;
    const index = feedItems.findIndex(item => item.kind === 'agent' &&
      onlineIds.has(item.item.hostId) && herdStatus(item.item) === 'blocked');
    if (index >= 0) scrollToFeedIndex(index);
    setRevealBlocked(false);
  }, [feedItems, onlineIds, revealBlocked, scrollToFeedIndex]);

  const jumpToBlocked = () => {
    const first = feedItems.find(item => item.kind === 'space'
      ? !item.offline && item.blocked
      : item.kind === 'agent' && onlineIds.has(item.item.hostId) && herdStatus(item.item) === 'blocked');
    if (first?.kind === 'space' && !first.expanded) toggleGroup(first.key);
    setRevealBlocked(true);
  };
  const offlineIndices = feedItems.flatMap((item, index) =>
    item.kind === 'host-header' && !item.queue?.connected ? [index] : []);
  const menuItem = agentMenuTarget
    ? agents.find(item => herdPaneKey(item) === herdPaneKey(agentMenuTarget) &&
        item.agent.workspace_id === agentMenuTarget.agent.workspace_id &&
        item.agent.terminal_id === agentMenuTarget.agent.terminal_id)
    : undefined;
  const agentName = (item?: HerdQueueAgent | null) => {
    const kind = item?.agent.agent?.trim() || item?.agent.agent_session?.agent.trim();
    const known = agentKinds.find(value => value === kind);
    return known ? agentNames[known] : kind || t('launcher.shell');
  };
  const menuName = agentName(menuItem);
  const hasActions = useCallback((item: HerdQueueAgent, editable?: boolean) => {
    const state = agentActionState({
      kind: item.agent.agent,
      corePinned: item.corePinned,
      preference: item.control,
      session: item.agent.agent_session,
    });
    return !!(editable || state.sessionValue || (state.launch && !item.route && onCopyAgent) ||
      (state.restart && onRestartAgent) || (state.pin && onSetAgentPinned) || (state.unread && onMarkAgentUnread));
  }, [onCopyAgent, onRestartAgent, onSetAgentPinned, onMarkAgentUnread]);
  const menuPreference = menuItem?.control;
  const editableSingle = menuItem && feedItems.some(row => row.kind === 'agent' && row.editable && row.item === menuItem);
  const menuAvailable = !!menuItem && onlineIds.has(menuItem.hostId) && hasActions(menuItem, editableSingle);
  useEffect(() => {
    if (agentMenuTarget && !menuAvailable) setAgentMenuTarget(null);
  }, [agentMenuTarget, menuAvailable]);
  const singleAction = useCallback((item: HerdQueueAgent, action: 'add' | 'edit' | 'close') => {
    const hostId = item.hostId;
    const spaceId = item.agent.workspace_id;
    setAgentMenuTarget(null);
    setSpaceAction(action === 'add' ? { kind: 'launch', hostId, spaceId }
      : { kind: 'edit', hostId, spaceId, draft: item.workspaceLabel, closing: action === 'close' });
  }, []);
  const { viewableKeys, onViewableItemsChanged } = useViewableKeys();

  const renderFeedItem = useCallback(
    ({ item, index }: ListRenderItemInfo<FeedItem>) => {
      if (item.kind === 'empty') {
        return (
          <Text
            testID="herd-no-spaces"
            className="px-4 py-2 text-sm text-muted-foreground"
          >
            {t('herd.noSpaces')}
          </Text>
        );
      }
      if (item.kind === 'space') {
        const { hostId, spaceId } = item;
        const followsMachine = feedItems[index - 1]?.kind === 'host-header';
        const title = item.title || t('herd.untitledSpace');
        const canCollapse = !normalizedSearch;
        const disabled = !canCollapse && !item.editable;
        const counts = !item.expanded && (item.blocked > 0 || item.done > 0) && (
          <View className="flex-row flex-wrap items-center gap-2">
            {item.blocked > 0 && (
              <Text className="text-[11px]" style={{ color: item.offline ? colors.textSecondary : colors.blocked }}>{t('herd.directoryBlocked', { count: item.blocked })}</Text>
            )}
            {item.done > 0 && (
              <Text className="text-[11px]" style={{ color: item.offline ? colors.textSecondary : colors.done }}>{t('herd.directoryDone', { count: item.done })}</Text>
            )}
          </View>
        );
        const editSpace = (closing = false) => setSpaceAction({
          kind: 'edit', hostId, spaceId, draft: item.title, closing,
        });
        return (
          <View className="flex-row items-stretch">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: canCollapse ? item.expanded : undefined, disabled }}
              accessibilityLabel={t('herd.spaceOnHost', { space: title, host: item.host })}
              accessibilityValue={{ text: [
                t('herd.windowCount', { count: item.count }),
                item.blocked ? t('herd.directoryBlocked', { count: item.blocked }) : '',
                item.done ? t('herd.directoryDone', { count: item.done }) : '',
              ].filter(Boolean).join(', ') }}
              accessibilityHint={item.editable ? t('herd.renameSpaceHint') : undefined}
              disabled={disabled}
              onPress={canCollapse ? hapticPress(() => toggleGroup(item.key)) : undefined}
              onLongPress={item.editable ? hapticPress(() => editSpace()) : undefined}
              accessibilityActions={item.editable ? [
                { name: 'edit-space', label: t('herd.editSpace') },
                { name: 'close-space', label: t('herd.closeSpace') },
              ] : undefined}
              onAccessibilityAction={item.editable ? ({ nativeEvent }) => {
                if (nativeEvent.actionName === 'edit-space') editSpace();
                if (nativeEvent.actionName === 'close-space') editSpace(true);
              } : undefined}
              className="min-w-0 flex-1 px-1"
            >
              <View className={`flex-row gap-2 ${followsMachine ? 'items-center' : 'items-end pb-2'}`} style={{ minHeight: lineHeight }}>
                <Text className={`shrink ${listStyles.group} text-muted-foreground`} numberOfLines={1} ellipsizeMode="head">{title}</Text>
                <Text className="shrink-0 font-mono text-[11px] text-muted-foreground">{item.count}</Text>
                <View className="flex-1" />
                {!stackHeader && counts}
                {canCollapse && <Icon as={ChevronRight} size={14} color={colors.textSecondary} style={{ transform: [{ rotate: item.expanded ? '90deg' : '0deg' }] }} />}
              </View>
              {stackHeader && counts}
            </Pressable>
            {item.editable && (
              <Pressable accessibilityRole="button" accessibilityLabel={t('herd.addPaneTo', { space: title, host: item.host })}
                style={{ height: lineHeight }}
                className={`w-12 items-center ${followsMachine ? 'justify-center' : 'justify-end pb-2'}`}
                onPress={hapticPress(() => setSpaceAction({ kind: 'launch', hostId, spaceId }))}>
                <Icon as={Plus} size={18} color={colors.link} />
              </Pressable>
            )}
          </View>
        );
      }
      if (item.kind === 'host-header') {
        const { queue, host, label } = item;
        const samples = queue && telemetry?.get(queue.id);
        const latency = samples?.latencyMs ?? null;
        const pending = queue?.pending ?? (host && connectingHostIds?.has(host.id) ? 'connecting' : undefined);
        const edit = host && onEditHost ? hapticPress(() => onEditHost(host)) : undefined;
        const editLabel = t('hosts.edit', { host: label });
        const editAction = edit ? {
          accessibilityActions: [{ name: 'edit-host', label: editLabel }],
          onAccessibilityAction: ({ nativeEvent }: AccessibilityActionEvent) => {
            if (nativeEvent.actionName === 'edit-host') edit();
          },
        } : undefined;
        const connect = !pending && host && onConnectSavedHost ? hapticPress(() => onConnectSavedHost(host)) : undefined;
        return (
          <SwipeableMachineHeader gap={machineGap(index)} edit={edit} editLabel={editLabel}>
            <View className={stackHeader ? 'flex-col' : 'flex-row'} style={{
              height: headerHeight,
              backgroundColor: queue?.connected ? colors.surfaceRaised : colorWithAlpha(colors.warning, '30'),
            }}>
              <Pressable
                className={stackHeader ? 'min-w-0 flex-1 px-5' : 'min-w-0 flex-1 flex-row items-center justify-between px-5'}
                testID={queue?.connected ? 'herd-new-session' : undefined}
                accessibilityRole="button"
                accessibilityLabel={queue?.connected ? t('launcher.machine', { host: label }) : label}
                {...editAction}
                accessibilityHint={edit ? t('hosts.editHint') : undefined}
                disabled={!queue?.connected && !connect && !edit}
                onPress={queue?.connected ? hapticPress(() => openLauncher(queue)) : connect}
              >
                <View className="min-w-0 flex-1 flex-row items-center gap-2">
                  {queue?.connected ? <MachineIcon value={host?.machineIcon} /> : <Icon as={WifiOff} size={16} color={colors.textSecondary} />}
                  <Text className={`shrink ${listStyles.heading}`} numberOfLines={1} accessibilityRole="header">
                    {label}
                  </Text>
                </View>
                {queue?.connected ? (
                  <View className="flex-row items-center gap-2" style={stackHeader ? { height: lineHeight } : undefined}>
                    {latency !== null && (
                      <Text className="font-mono text-[11px] text-muted-foreground">
                        {latency}ms
                      </Text>
                    )}
                    <LatencySparkline samples={samples?.latencyHistory ?? []} fallbackLatencyMs={latency} />
                    <View className="size-7 items-center justify-center">
                      <Icon as={Plus} size={listStyles.addSize} color={colors[listStyles.actionColor]} />
                    </View>
                  </View>
                ) : null}
              </Pressable>
              {!queue?.connected && (
                <View className="flex-row items-center gap-2 pr-5" style={stackHeader ? { height: lineHeight, paddingLeft: 20 } : undefined}>
                  <LastSeen
                    compact={compactTimer && !!connect}
                    status={pending ?? (queue ? 'disconnected' : undefined)}
                    timestamp={Math.max(queue?.lastActivityMs ?? 0, samples?.lastSuccessMs ?? 0, Date.parse(host?.lastConnectedAt ?? '') || 0)}
                  />
                  {pending && !queue && <ActivityIndicator size="small" color={colors.text} />}
                  {connect && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('hosts.connectTo', { host: label })}
                      {...editAction}
                      className="ml-auto flex-row items-center self-stretch gap-1"
                      onPress={connect}
                    >
                      <Text className="shrink-0 text-sm font-semibold">{t('common.connect')}</Text>
                      <Icon as={ChevronRight} size={16} color={colors.text} />
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          </SwipeableMachineHeader>
        );
      }
      const machineId = herdMachineId(item.item);
      return (
        <AnimationVisibilityProvider
          enabled={viewableKeys.has(item.key)}
        >
          <AgentRow
            key={item.layout}
            client={getClient?.(item.item.hostId)}
            selected={machineId === selectedHostId &&
              (item.item.route?.ownerPaneId ?? item.item.agent.pane_id) === selectedPaneId}
            item={item.item}
            position={item.position}
            layout={item.layout}
            onSpaceAction={item.editable ? singleAction : undefined}
            onOpenTerminal={onOpenTerminal}
            onOpenFiles={onOpenFiles}
            readOnly={!onlineIds.has(item.item.hostId)}
            onCloseTab={requestClose}
            busy={agentActionKey === herdPaneKey(item.item)}
            actionPending={agentActionKey !== null || closingTabKey !== null}
            onActions={hasActions(item.item, item.editable) ? setAgentMenuTarget : undefined}
          />
        </AnimationVisibilityProvider>
      );
    },
    [
      agentActionKey,
      feedItems,
      machineGap,
      headerHeight,
      lineHeight,
      stackHeader,
      compactTimer,
      selectedHostId,
      selectedPaneId,
      requestClose,
      singleAction,
      hasActions,
      closingTabKey,
      normalizedSearch,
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
      openLauncher,
      toggleGroup,
      viewableKeys,
    ],
  );

  return (
    <View className="flex-1 bg-background">
      <View className="flex-row items-center px-4 py-1">
        <ScrollView
          className="min-w-0 flex-1"
          testID="spaces-navigation"
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="grow flex-row items-center gap-1"
        >
          {blockedCount > 0 && (
            <JumpButton label={`Needs you · ${blockedCount}`} color={colors.blocked} onPress={jumpToBlocked} />
          )}
          {feedItems.map((item, index) => item.kind === 'host-header' && (
            <JumpButton key={item.key} label={item.label} onPress={() => scrollToFeedIndex(index)} />
          ))}
          {offlineIndices.length > 0 && (
            <JumpButton label={`Offline · ${offlineIndices.length}`} onPress={() => scrollToFeedIndex(offlineIndices[0])} />
          )}
          <View className="flex-1" />
          {onOpenBrowser && (
            <Pressable
              accessibilityLabel={t('terminal.openBrowser')}
              accessibilityRole="button"
              style={{ height: lineHeight }}
              className="w-12 items-center justify-center rounded-full"
              onPress={hapticPress(onOpenBrowser)}
            >
              <Icon as={Globe2} size={18} color={colors.textSecondary} />
            </Pressable>
          )}
        </ScrollView>
        {onOpenSettings && (
          <Pressable
            accessibilityLabel={t('settings.title')}
            accessibilityRole="button"
            style={{ height: lineHeight }}
            className="w-12 items-center justify-center rounded-full"
            onPress={hapticPress(onOpenSettings)}
          >
            <Icon as={SettingsIcon} size={18} color={colors.textSecondary} />
          </Pressable>
        )}
      </View>

      <FlatList
        ref={flatListRef}
        className="flex-1"
        contentContainerClassName="px-4"
        contentContainerStyle={{
          paddingBottom: Math.max(bottom, CARD_GAP),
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
        stickyHeaderIndices={stickyHeaderIndices}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={12}
        windowSize={7}
        maxToRenderPerBatch={8}
        updateCellsBatchingPeriod={50}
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
          feedMovedRef.current = true;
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
            scrollToFeedIndex(info.index);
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
                  placeholder={t('herd.searchAgents')}
                  placeholderTextColor={colors.textTertiary}
                  returnKeyType="search"
                  style={{ color: colors.text }}
                  value={searchQuery}
                  onFocus={() => {
                    searchFocusedRef.current = true;
                    feedMovedRef.current = true;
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
                    className="size-12 items-center justify-center rounded-full"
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

      {targetQueue && validTarget && spaceAction && spaceAction.kind !== 'edit' && (
        <SessionLauncher
          key={targetQueue.id}
          host={targetQueue}
          remote={getLauncherRemote?.(targetQueue.id)}
          preferred={agentCommand.trim().split(/\s+/)[0]}
          busy={workspaceBusy}
          onClose={() => setSpaceAction(undefined)}
          onCreate={spaceAction.kind === 'pick' ? {
            rows: agents,
            pick: spaceId => setSpaceAction({ kind: 'launch', hostId: targetQueue.id, spaceId }),
            remove: spaceId => submitSpaceAction(() => onCloseSpace(targetQueue.id, spaceId)),
          } : targetSpace
            ? { space: targetSpace.label, add: choice => submitSpaceAction(() => onAddPane(targetQueue.id, targetSpace.workspace_id, choice)) }
            : { folder: (path, choice) => submitSpaceAction(() => onCreateWorkspace(targetQueue.id, path, choice)) }}
        />
      )}
      {targetQueue && targetSpace && spaceAction?.kind === 'edit' && (
        <ResourceEditorSheet
          visible
          icon={spaceAction.closing ? Trash : TerminalIcon}
          title={spaceAction.closing ? t('herd.closeWorkspaceTitle') : t('herd.editSpace')}
          context={targetQueue.label}
          destructive={spaceAction.closing}
          busy={workspaceBusy}
          saveLabel={spaceAction.closing ? t('herd.closeSpace') : t('common.save')}
          onClose={() => setSpaceAction(undefined)}
          onSave={() => {
            if (spaceAction.closing) {
              return submitSpaceAction(() => onCloseSpace(targetQueue.id, targetSpace.workspace_id));
            }
            const label = spaceAction.draft.trim();
            if (!label) return;
            return submitSpaceAction(() => onRenameSpace(targetQueue.id, targetSpace.workspace_id, label));
          }}>
          {spaceAction.closing ? (
            <Text>{t('herd.closeSpaceCopy', { space: targetSpace.label })}</Text>
          ) : (
            <>
              <ResourceEditorField label={t('herd.spaceName')}>
                <Input accessibilityLabel={t('herd.spaceName')} autoCapitalize="none" autoCorrect={false}
                  editable={!workspaceBusy} value={spaceAction.draft}
                  onChangeText={draft => setSpaceAction({ ...spaceAction, draft })} />
              </ResourceEditorField>
              <Button variant="ghost" disabled={workspaceBusy} accessibilityLabel={t('herd.closeSpace')}
                onPress={() => setSpaceAction({ ...spaceAction, closing: true })}>
                <Icon as={Trash} size={18} color={colors.error} />
                <Text style={{ color: colors.error }}>{t('herd.closeSpace')}</Text>
              </Button>
            </>
          )}
        </ResourceEditorSheet>
      )}
      <AppAlertPopup
        message={appAlert?.message}
        title={appAlert?.title || ''}
        visible={appAlert !== null}
        onClose={() => setAppAlert(null)}
      />
      <AgentActionsPopup
        onEditSpace={editableSingle && menuItem ? () => singleAction(menuItem, 'edit') : undefined}
        onCloseSpace={editableSingle && menuItem ? () => singleAction(menuItem, 'close') : undefined}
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
        visible={menuAvailable}
        label={menuItem ? herdAgentLabel(menuItem) : ''}
        context={[menuName, menuItem?.workspaceLabel, menuItem?.hostLabel].filter(Boolean).join(' · ')}
        agentName={menuName}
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
          menuItem && !menuItem.route && onCopyAgent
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
        title={t('herd.newAgentInFolder', { agent: agentName(copyTarget) })}
        context={copyTarget?.tabLabel}
        icon={Plus}
        busy={agentActionKey !== null}
        saveLabel={t('common.create')}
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

function LastSeen({ timestamp, status, compact }: {
  compact: boolean;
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
      accessibilityLabel={status ? `${t(`status.${status}`)}, ${lastSeen}` : lastSeen}
    >
      {compact ? duration : lastSeen}
    </Text>
  );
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
  if (Platform.OS === 'ios') {
    return { borderColor, borderTopWidth: position === 'middle' || position === 'last' ? StyleSheet.hairlineWidth : 0 };
  }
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
          <Rect
            key={`outage-${index}`}
            x={bandX}
            y={1}
            width={bandWidth}
            height={LATENCY_SPARKLINE_HEIGHT - 2}
            rx={1}
            fill={outageBandFill}
          />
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
      {lastSample.latencyMs !== null && (
        <Circle cx={xForTime(lastSample.timestampMs)} cy={yForLatency(lastSample.latencyMs)} r={1.8} fill={strokeColor} />
      )}
    </Svg>
  );
});

function JumpButton({ color, label, onPress }: {
  color?: string;
  label: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Jump to ${label}`}
      style={{ minHeight: TARGET_HEIGHT }}
      className="min-w-12 items-center justify-center rounded-lg px-2 active:bg-secondary ios:rounded-full ios:bg-card ios:px-3"
      onPress={hapticPress(onPress)}
    >
      <Text className={listStyles.action} style={{ color: color ?? colors[listStyles.actionColor] }}>
        {label}
      </Text>
    </Pressable>
  );
}

function useFeedSwipe(actionWidth: number, gestureDisabled: boolean) {
  const translateX = useSharedValue(0);
  const [revealed, setRevealed] = useState(false);
  const contentStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));
  const settle = useCallback((open: boolean) => {
    setRevealed(open);
    translateX.value = withSpring(open ? -actionWidth : 0, DEFAULT_SPRING_CONFIG);
  }, [actionWidth, translateX]);

  useEffect(() => {
    if (gestureDisabled) settle(false);
  }, [gestureDisabled, settle]);

  const panResponder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_event, gesture) =>
      !gestureDisabled && shouldClaimHerdTabSwipe(gesture.dx, gesture.dy, revealed),
    onPanResponderGrant: () => cancelAnimation(translateX),
    onPanResponderMove: (_event, gesture) => {
      translateX.value = herdTabSwipeOffset(gesture.dx, revealed, actionWidth);
    },
    onPanResponderRelease: (_event, gesture) => {
      settle(shouldRevealHerdTabAction(gesture.dx, gesture.vx, revealed, actionWidth));
    },
    onPanResponderTerminate: () => settle(false),
    onPanResponderTerminationRequest: () => false,
  }), [actionWidth, gestureDisabled, revealed, settle, translateX]);

  return { translateX, contentStyle, revealed, settle, panResponder };
}

function SwipeableMachineHeader({ children, gap, edit, editLabel }: {
  children: ReactNode;
  gap: number;
  edit?: () => void;
  editLabel: string;
}) {
  const { colors } = useTheme();
  const { translateX, contentStyle, revealed, settle, panResponder } = useFeedSwipe(TARGET_HEIGHT, !edit);
  const revealStyle = useAnimatedStyle(() => ({ width: Math.max(0, -translateX.value) }));

  return (
    <View className="-mx-4 overflow-hidden bg-background" style={{ paddingTop: gap }} {...panResponder.panHandlers}>
      <Animated.View style={contentStyle}>
        {children}
        {revealed && (
          <Pressable accessible={false} className="absolute inset-0" onPress={() => settle(false)} />
        )}
      </Animated.View>
      {edit && (
        <Animated.View
          className="absolute bottom-0 right-0 overflow-hidden bg-primary"
          style={[{ top: gap }, revealStyle]}
          pointerEvents={revealed ? 'auto' : 'none'}
          accessibilityElementsHidden={!revealed}
          importantForAccessibility={revealed ? 'auto' : 'no-hide-descendants'}
        >
          <View className="absolute inset-y-0 right-0 items-center justify-center" style={{ width: TARGET_HEIGHT }}>
            <Icon as={SettingsIcon} size={20} color={colors.onPrimary} />
            {revealed && (
              <Pressable
                className="absolute inset-0"
                accessibilityRole="button"
                accessibilityLabel={editLabel}
                onPress={() => {
                  settle(false);
                  edit();
                }}
              />
            )}
          </View>
        </Animated.View>
      )}
    </View>
  );
}

const AgentRow = memo(
  function AgentRowComponent({
    selected,
    client,
    item,
    position,
    layout,
    onSpaceAction,
    readOnly,
    onCloseTab,
    onOpenTerminal,
    onOpenFiles,
    onActions,
    busy,
    actionPending,
  }: {
    selected: boolean;
    client?: HerdrClient;
    item: HerdQueueAgent;
    position: GroupPos;
    layout: PaneLayout;
    onSpaceAction?: (item: HerdQueueAgent, action: 'add' | 'edit' | 'close') => void;
    readOnly: boolean;
    onCloseTab: (item: HerdQueueAgent) => void;
    onOpenTerminal: (hostId: string, agent: AgentInfo, logicalTerminalId?: string) => void;
    onOpenFiles: (hostId: string, agent: AgentInfo) => void;
    onActions?: (item: HerdQueueAgent) => void;
    busy: boolean;
    actionPending: boolean;
  }) {
    const { colors } = useTheme();
    const { t } = useTranslation();
    const { agent } = item;
    const git = useCachedRemoteGitState(item.route ? undefined : client, agent.foreground_cwd || agent.cwd);
    const via = item.route ? t('herd.viaHost', { host: item.route.viaLabel }) : undefined;
    const gitLabel = [
      git.branch,
      git.changedFiles === undefined ? undefined
        : git.changedFiles ? t('herd.gitChanges', { count: git.changedFiles }) : t('herd.gitClean'),
    ].filter(Boolean).join(HERD_AGENT_LABEL_SEPARATOR);
    const rowLabel = herdAgentLabel(item);
    const delegated = item.coreHierarchy?.delegated ?? false;
    const gestureDisabled = readOnly || actionPending || delegated;
    const agentLabel =
      agent.agent_session?.agent.trim() || agent.agent?.trim();
    const status = herdStatus(item);
    const detail = agentLabel === 'codex' && status !== 'idle' && status === paneDisplayStatus(agent)
      ? agent.title?.trim() : undefined;
    const subtitle = detail && detail !== rowLabel && detail.toLowerCase() !== status && detail !== 'Working'
      ? detail : undefined;
    const isBlocked = !readOnly && status === 'blocked';
    const rawState = busy
      ? t('herd.applyingAgentAction')
      : agent.state_labels?.[status] || (!agentLabel && status === 'unknown' ? '' : status);
    const stateLabel =
      rawState.length > 0
        ? rawState.charAt(0).toUpperCase() + rawState.slice(1)
        : rawState;
    const tone = readOnly ? colors.textSecondary : status === 'idle'
      ? sessionTabStatusColor(status, item.terminalStatus, colors)
      : statusColor(status, colors);
    const spaceName = herdSpaceName(item) || t('herd.untitledTask');
    const pathLabel = layout === 'pinned' ? `${item.hostLabel}:${spaceName}` : spaceName;
    const radiusStyle = groupedLozengeRadius(position);
    const borderStyle = groupedLozengeBorder(
      position,
      isBlocked ? colorWithAlpha(colors.blocked, '33') : colors.divider,
    );

    const addWidth = onSpaceAction && !delegated ? TARGET_HEIGHT : 0;
    const actionWidth = TARGET_HEIGHT + addWidth;
    const addLabel = t('herd.addPaneTo', { space: spaceName, host: item.hostLabel });
    const { translateX, contentStyle, revealed, settle, panResponder } = useFeedSwipe(actionWidth, gestureDisabled);
    const revealStyle = useAnimatedStyle(() => ({
      // Extend the red backing under the moving corners, keeping the
      // actual Close button fixed at the right edge.
      width: translateX.value < 0 ? radii.md - translateX.value : 0,
    }));
    const requestAdd = () => {
      settle(false);
      if (!gestureDisabled) onSpaceAction?.(item, 'add');
    };
    const requestClose = () => {
      settle(false);
      if (!gestureDisabled) onCloseTab(item);
    };
    const closeLabel = t('session.closeTab', { tab: item.tabLabel });

    return (
        <View className="relative overflow-hidden" style={layout !== 'grouped' && (position === 'first' || position === 'only')
          ? { ...radiusStyle, marginTop: CARD_GAP } : radiusStyle}>
          <Animated.View
            className="absolute inset-y-0 right-0 overflow-hidden"
            style={revealStyle}
            accessibilityElementsHidden={!revealed}
            importantForAccessibility={revealed ? 'yes' : 'no-hide-descendants'}
          >
            {/* Only back the curved corners. A full-height overlap can bleed
                through a square separator when Android rounds the row height. */}
            <View className="absolute inset-y-0 right-0 bg-destructive" style={{ left: radii.md }} />
            {addWidth > 0 && (
              <View className="absolute inset-y-0 items-center justify-center bg-primary"
                style={{ width: addWidth, right: TARGET_HEIGHT }}>
                <Icon as={Plus} size={18} color={colors.onPrimary} />
                {revealed && !gestureDisabled && (
                  <Pressable className="absolute inset-0" accessibilityRole="button"
                    accessibilityLabel={addLabel} onPress={hapticPress(requestAdd)} />
                )}
              </View>
            )}
            {radiusStyle.borderTopRightRadius > 0 && (
              <View className={`absolute left-0 top-0 ${addWidth ? 'bg-primary' : 'bg-destructive'}`} style={{ width: radii.md, height: radii.md }} />
            )}
            {radiusStyle.borderBottomRightRadius > 0 && (
              <View className={`absolute left-0 bottom-0 ${addWidth ? 'bg-primary' : 'bg-destructive'}`} style={{ width: radii.md, height: radii.md }} />
            )}
            <View
              className="absolute inset-y-0 right-0 items-center justify-center"
              style={{ width: TARGET_HEIGHT }}
            >
              <Icon as={Trash} size={18} className="text-destructive-foreground" />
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
              layout !== 'grouped' && (position === 'middle' || position === 'last')
                ? { ...borderStyle, borderTopWidth: 0 } : borderStyle,
              contentStyle,
              {
                backgroundColor: selected ? colors.primaryContainer : readOnly ? colors.surfaceRaised : isBlocked
                  ? colors.blockedContainer
                  : colors.surface,
              },
            ]}
            {...panResponder.panHandlers}
          >
            {selected && (
              <View pointerEvents="none" className="absolute inset-y-0 left-0 w-[3px]" style={{ backgroundColor: colors.link }} />
            )}
            {isBlocked || item.corePinned ? (
              <View
                pointerEvents="none"
                className="absolute right-[5px] top-[5px] size-[13px] items-center justify-center"
              >
                {isBlocked
                  ? <View className="size-[7px] rounded-full" style={{ backgroundColor: colors.blocked }} />
                  : <Icon as={Pin} size={13} color={colors.textTertiary} />}
              </View>
            ) : null}
            <Pressable
              accessibilityState={selected ? { selected: true } : undefined}
              testID={layout === 'pinned' ? `herd-pinned-${item.hostId}-${agent.pane_id}`
                : layout === 'single' ? `herd-single-${spaceName}` : undefined}
              accessibilityActions={
                readOnly || actionPending
                  ? undefined
                  : [
                      ...(onActions ? [{ name: 'agent-actions', label: t('herd.agentActions') }] : []),
                      ...(!item.route ? [{
                        name: 'open-files',
                        label: t('terminal.openFiles'),
                      }] : []),
                      ...(onSpaceAction ? [
                        { name: 'add-pane', label: addLabel },
                        { name: 'edit-space', label: t('herd.editSpace') },
                        { name: 'close-space', label: t('herd.closeSpace') },
                      ] : []),
                      ...(!gestureDisabled && !revealed ? [{
                        name: 'close-tab',
                        label: closeLabel,
                      }] : []),
                    ]
              }
              accessibilityLabel={
                t(layout === 'pinned' ? 'herd.openPinnedTerminal' : 'herd.openAgentTerminal', {
                  agent: rowLabel,
                  host: item.hostLabel,
                }) +
                (via ? `, ${via}` : '') +
                (readOnly ? ', Offline' : '') +
                (stateLabel ? `, ${readOnly ? 'last known ' : ''}${stateLabel}` : '') +
                (subtitle ? `, ${subtitle}` : '')
              }
              accessibilityRole="button"
              className="min-h-[62px] w-full flex-row items-center gap-2.5 px-3.5 py-2.5"
              onAccessibilityAction={event => {
                if (readOnly || actionPending) return;
                if (event.nativeEvent.actionName === 'agent-actions') {
                  onActions?.(item);
                } else if (event.nativeEvent.actionName === 'open-files' && !item.route) {
                  onOpenFiles(item.hostId, agent);
                } else if (event.nativeEvent.actionName === 'add-pane') {
                  onSpaceAction?.(item, 'add');
                } else if (event.nativeEvent.actionName === 'edit-space') {
                  onSpaceAction?.(item, 'edit');
                } else if (event.nativeEvent.actionName === 'close-space') {
                  onSpaceAction?.(item, 'close');
                } else if (event.nativeEvent.actionName === 'close-tab' && !delegated) {
                  requestClose();
                }
              }}
              onPress={hapticPress(() => {
                if (revealed) settle(false);
                else if (item.logicalTerminalId) onOpenTerminal(item.hostId, agent, item.logicalTerminalId);
                else onOpenTerminal(item.hostId, agent);
              })}
              onLongPress={
                readOnly || actionPending || !onActions
                  ? undefined
                  : hapticPress(() => onActions(item))
              }
            >
              <View className="min-w-0 flex-1">
                <Text
                  className={listStyles.title}
                  style={readOnly ? { color: colors.textSecondary } : undefined}
                  numberOfLines={1}
                >
                  {rowLabel}
                </Text>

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
                    className={`min-w-0 shrink font-mono ${listStyles.subtitle} text-muted-foreground`}
                    numberOfLines={1}
                  >
                    {[pathLabel, via, gitLabel].filter(Boolean).join(HERD_AGENT_LABEL_SEPARATOR)}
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

              {stateLabel ? (
                <View
                  className="items-end justify-center pl-1"
                  style={isBlocked || item.corePinned ? { paddingTop: 6 } : undefined}
                >
                  <Text
                    className={listStyles.status}
                    style={{ color: tone }}
                  >
                    {stateLabel}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          </Animated.View>
        </View>
    );
  },
  (previous, next) =>
    previous.item.agent === next.item.agent &&
    previous.item.hostId === next.item.hostId &&
    previous.item.hostLabel === next.item.hostLabel &&
    previous.item.route === next.item.route &&
    previous.item.logicalTerminalId === next.item.logicalTerminalId &&
    previous.item.workspaceLabel === next.item.workspaceLabel &&
    previous.item.tabLabel === next.item.tabLabel &&
    previous.item.paneLabel === next.item.paneLabel &&
    previous.item.corePinned === next.item.corePinned &&
    previous.item.coreHierarchy === next.item.coreHierarchy &&
    previous.selected === next.selected &&
    previous.layout === next.layout &&
    previous.onSpaceAction === next.onSpaceAction &&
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

function herdPaneKey(item: HerdQueueAgent): string {
  return JSON.stringify([item.hostId, item.agent.pane_id]);
}

function herdSpaceName({ workspaceLabel, agent }: HerdQueueAgent) {
  return workspaceLabel || (agent.foreground_cwd || agent.cwd || '').split('/').filter(Boolean).pop();
}

function herdAgentLabel(item: HerdQueueAgent): string {
  const label = herdTabLabel(item);
  return item.paneLabel
    ? label + HERD_AGENT_LABEL_SEPARATOR + item.paneLabel : label;
}

function herdTabLabel(item: HerdQueueAgent): string {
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
