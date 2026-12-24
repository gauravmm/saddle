import {
  HerdrAgentStatus,
  LocalAlertCoordinator,
  LocalAlertDelivery,
  LocalAlertEffectAdmission,
  LocalAlertScope,
  LocalAlertAction_Tags,
  LocalAlertOutcome,
  type AppPaneRoute,
  type AppSessionProjection,
  type LocalAlertEffect,
  type LocalAlertRequest,
  type LocalAlertRuntime,
} from 'react-native-saddle-ssh';
import * as Notifications from 'expo-notifications';
import { Alert, Platform, Vibration } from 'react-native';

import type { AgentInfo, AgentStatus } from '../types';
import type { AgentNotificationTarget } from '../lib/notificationNavigation';
import { agentNotificationTitle } from '../lib/agentStatusEvents';
import {
  AGENT_BANNER_CHANNEL_ID,
  AGENT_NOTIFICATION_THREAD_ID,
  AGENT_PUSH_CHANNEL_ID,
} from '../lib/notificationChannels';
import type { AgentAlertLevel } from './devicePreferences';
import {
  armPersistentAgentAlert,
  dismissPersistentAgentAlert,
  prepareSpokenAgentAlert,
} from './backgroundMonitoring';
import i18n from '../i18n';
import { setNotificationDeliveryAvailable } from './notificationPipelineHealth';
import {
  notificationRuntimes,
  subscribeNotificationRuntimeChanges,
} from './notificationRuntimeRegistry';
import { reportBackgroundFailure } from './backgroundOperations';
import {
  operationalErrorDetails,
  recordOperationalDiagnostic,
} from './operationalDiagnostics';

const PERSISTENT_CHANNEL_ID = 'agent-state-v3';
const BRIEF_CHANNEL_ID = 'agent-state-brief-v1';
const REGULAR_CHANNEL_ID = 'agent-state-regular-v1';
const SILENT_CHANNEL_ID = 'agent-state-silent-v1';
const QUIET_CHANNEL_ID = 'agent-state-quiet-v1';
const ALERT_LEVEL_DATA_KEY = 'agentAlertLevel';
const QUIET_REPLACEMENT_DATA_KEY = 'quietReplacement';
const CORE_SEEN_LABEL = 'herdr.seen';
const CORE_TURN_LABEL = 'hc.turn';
const ALERT_VIBRATION_PATTERN = [
  300, 100, 300, 100, 300, 100, 300, 2000, 300, 100, 300, 100, 300, 100, 300,
  2000, 300, 100, 300, 100, 300, 100, 300, 2000,
];
const BRIEF_VIBRATION_PATTERN = [0, 200];
const NO_VIBRATION_PATTERN = [0];
const DEFAULT_PERSISTENT_ALERT_TIMEOUT_MS = 30_000;
const DELIVERY = {
  persistent: LocalAlertDelivery.Persistent,
  brief: LocalAlertDelivery.Brief,
  regular: LocalAlertDelivery.Regular,
};
const STATUS: Record<AgentStatus, HerdrAgentStatus> = {
  idle: HerdrAgentStatus.Idle,
  working: HerdrAgentStatus.Working,
  blocked: HerdrAgentStatus.Blocked,
  done: HerdrAgentStatus.Done,
  unknown: HerdrAgentStatus.Unknown,
};
const STATUS_NAME: Record<HerdrAgentStatus, AgentStatus> = {
  [HerdrAgentStatus.Idle]: 'idle',
  [HerdrAgentStatus.Working]: 'working',
  [HerdrAgentStatus.Blocked]: 'blocked',
  [HerdrAgentStatus.Done]: 'done',
  [HerdrAgentStatus.Unknown]: 'unknown',
};

function parseCoreTurn(value: string | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** True when Herdr Core records that the user already saw the agent's latest turn. */
export function isCoreAgentSeen(agent: Pick<AgentInfo, 'state_labels'> | undefined): boolean {
  const labels = agent?.state_labels;
  if (!labels) return false;
  const seen = parseCoreTurn(labels[CORE_SEEN_LABEL]);
  const turn = parseCoreTurn(labels[CORE_TURN_LABEL]);
  return seen !== null && turn !== null && seen >= turn;
}
function alertLabels(lng?: string) {
  return {
    needsAttention: (name: string) => i18n.t('alerts.needsAttention', { name, lng }),
    finished: (name: string) => i18n.t('alerts.finished', { name, lng }),
  };
}
const ALERT_LABELS = alertLabels();
const ENGLISH_ALERT_LABELS = alertLabels('en');

export type AgentAlertDelivery = AgentAlertLevel | 'brief';
type AlertTarget = Pick<AgentNotificationTarget, 'hostId' | 'paneId'>;
interface AlertContext {
  hostName?: string;
  workspaceName?: string;
}
let coordinator: LocalAlertCoordinator | undefined;

function runtimeFor(hostId: string): LocalAlertRuntime | undefined {
  const runtime = notificationRuntimes.get(hostId);
  return (
    runtime && {
      runtimeId: runtime.runtimeId,
      incarnation: BigInt(runtime.runtimeIncarnation),
    }
  );
}

function native(): LocalAlertCoordinator {
  if (!coordinator) {
    coordinator = new LocalAlertCoordinator();
    for (const hostId of notificationRuntimes.keys())
      reportBackgroundFailure(
        runEffects(
          coordinator,
          coordinator.setRuntime(hostId, runtimeFor(hostId)),
        ),
        'local-alert-runtime-attach',
      );
  }
  return coordinator;
}

subscribeNotificationRuntimeChanges(hostId => {
  if (coordinator)
    reportBackgroundFailure(
      runEffects(
        coordinator,
        coordinator.setRuntime(hostId, runtimeFor(hostId)),
      ),
      'local-alert-runtime-change',
    );
});

// Expo can present a previously scheduled alert after Rust has dismissed it
// and the OS notification list has already been reconciled.
const suppressedPanes = new Map<string, AlertTarget & { logicalId?: string }>();
const paneKey = (hostId: string, paneId: string) => JSON.stringify([hostId, paneId]);
const paneRoutes = new Map<string, Record<string, AppPaneRoute>>();
const profileIds = new Map<string, string>();
let suppressedRoutes = new Set<string>();

const logicalPanes = new Map<string, AlertTarget & { logicalId: string; selected: boolean }>();
const activeAlerts = new Map<string, AgentStatus>();
const focusedTerminals = new Set<string>();
// Rust tracks each asynchronous effect separately. The platform replaces
// alerts in place, so late completion of an old effect cannot cancel its successor.
const latestToken = new Map<string, string>();
const deliveries = new Map<string, { logicalId: string; identifier: string }>();

function stillActionable(data: Record<string, unknown>) {
  const key = data.logicalId;
  return typeof key === 'string' && !focusedTerminals.has(key) &&
    activeAlerts.has(key) && activeAlerts.get(key) === data.status;
}

export function updateAgentAlertRoutes(sessions: readonly AppSessionProjection[]): void {
  paneRoutes.clear();
  profileIds.clear();
  logicalPanes.clear();
  activeAlerts.clear();
  for (const session of sessions) {
    profileIds.set(session.id, session.hostId);
    if (session.paneRoutes) paneRoutes.set(session.id, session.paneRoutes);
    for (const [paneId, route] of Object.entries(session.terminalRoutes ?? {})) {
      const selected = route.eligible && session.connectionStatus === 'ready' && session.hostState?.freshness === 'fresh' &&
        session.paneRoutes?.[paneId]?.selected !== false;
      logicalPanes.set(paneKey(session.id, paneId), { hostId: session.id, paneId, logicalId: route.logicalId, selected });
    }
    for (const agent of session.hostState?.snapshot?.agents ?? []) {
      const pane = logicalPanes.get(paneKey(session.id, agent.pane_id));
      if (pane?.selected && !isCoreAgentSeen(agent) &&
          (agent.agent_status === 'blocked' || agent.agent_status === 'done' || agent.agent_status === 'idle')) {
        activeAlerts.set(pane.logicalId, agent.agent_status);
      }
    }
  }
  reconcileSuppressedRoutes();
}

function reconcileSuppressedRoutes(): void {
  const viewed = new Set<string>();
  focusedTerminals.clear();
  for (const pane of suppressedPanes.values()) {
    const { hostId, paneId } = pane;
    pane.logicalId ??= logicalPanes.get(paneKey(hostId, paneId))?.logicalId;
    if (pane.logicalId) focusedTerminals.add(pane.logicalId);
    const route = paneRoutes.get(hostId)?.[paneId];
    viewed.add(paneKey(route?.ownerSessionId ?? hostId, route?.ownerPaneId ?? paneId));
  }
  const next = new Set<string>();
  const dismiss: AlertTarget[] = [];
  const suppress = (hostId: string, paneId: string) => {
    const key = paneKey(hostId, paneId);
    if (!suppressedRoutes.has(key) && !next.has(key)) dismiss.push({ hostId, paneId });
    next.add(key);
  };
  for (const [hostId, routes] of paneRoutes) {
    for (const [paneId, route] of Object.entries(routes)) {
      const focused = viewed.has(paneKey(route.ownerSessionId, route.ownerPaneId));
      if (!route.selected || focused) suppress(hostId, paneId);
      if (focused) suppress(route.ownerSessionId, route.ownerPaneId);
    }
  }
  for (const pane of logicalPanes.values()) {
    if (!pane.selected || focusedTerminals.has(pane.logicalId)) suppress(pane.hostId, pane.paneId);
  }
  for (const key of latestToken.keys()) {
    if (!activeAlerts.has(key) || focusedTerminals.has(key)) latestToken.delete(key);
  }
  suppressedRoutes = next;
  if (!dismiss.length) return;
  const owner = native();
  // Dismiss in Rust synchronously to invalidate in-flight scheduling. Scan
  // the OS once for the whole handoff, including alerts from a previous run.
  reportBackgroundFailure(Promise.all([
    ...dismiss.map(target => runEffects(owner, owner.dismiss(new LocalAlertScope.Pane(target)))),
    dismissPresentedNotificationsMatching(data =>
      (typeof data.logicalId === 'string' && focusedTerminals.has(data.logicalId)) ||
      (typeof data.hostId === 'string' && typeof data.paneId === 'string' &&
        suppressedRoutes.has(paneKey(data.hostId, data.paneId)) && !stillActionable(data))),
  ]), 'agent-alert-route-change');
}

function paneSuppressed(hostId: unknown, paneId: unknown): boolean {
  if (typeof hostId !== 'string' || typeof paneId !== 'string') return false;
  if (suppressedRoutes.has(paneKey(hostId, paneId))) return true;
  for (const pane of suppressedPanes.values()) {
    if (pane.hostId === hostId && pane.paneId === paneId) return true;
  }
  return false;
}

Notifications.setNotificationHandler({
  handleNotification: notification => {
    const data = notification.request.content.data;
    const logical = data?.logicalId;
    const blocked = data && typeof logical === 'string'
      ? !stillActionable(data) || latestToken.get(logical) !== data.alertToken
      : paneSuppressed(data?.hostId, data?.paneId);
    if (blocked) {
      return Promise.resolve({
        shouldPlaySound: false,
        shouldSetBadge: false,
        shouldShowBanner: false,
        shouldShowList: false,
      });
    }
    if (data?.[QUIET_REPLACEMENT_DATA_KEY] === true) {
      return Promise.resolve({
        shouldPlaySound: false,
        shouldSetBadge: false,
        shouldShowBanner: false,
        shouldShowList: true,
        priority: Notifications.AndroidNotificationPriority.DEFAULT,
      });
    }
    const delivery = data?.[ALERT_LEVEL_DATA_KEY];
    return Promise.resolve({
      // Local agent audio belongs to the native playback unit. Android still
      // needs channel presentation; iOS must suppress the system's second tone.
      shouldPlaySound: Platform.OS === 'android' || delivery === undefined,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
      priority: Notifications.AndroidNotificationPriority.MAX,
    });
  },
});

export async function prepareAlerts(): Promise<void> {
  setNotificationDeliveryAvailable(false);
  if (Platform.OS === 'android') {
    try {
      await Notifications.setNotificationChannelAsync(PERSISTENT_CHANNEL_ID, {
        name: i18n.t('alerts.channelName'),
        importance: Notifications.AndroidImportance.HIGH,
        bypassDnd: true,
        enableLights: true,
        enableVibrate: true,
        vibrationPattern: ALERT_VIBRATION_PATTERN,
      });
      await Notifications.setNotificationChannelAsync(BRIEF_CHANNEL_ID, {
        name: i18n.t('alerts.channelName'),
        importance: Notifications.AndroidImportance.HIGH,
        enableLights: true,
        enableVibrate: true,
        vibrationPattern: BRIEF_VIBRATION_PATTERN,
      });
      await Notifications.setNotificationChannelAsync(REGULAR_CHANNEL_ID, {
        name: i18n.t('alerts.regularChannelName'),
        importance: Notifications.AndroidImportance.DEFAULT,
      });
      await Notifications.setNotificationChannelAsync(SILENT_CHANNEL_ID, {
        name: i18n.t('alerts.channelName'),
        importance: Notifications.AndroidImportance.HIGH,
        sound: null,
        enableLights: true,
        enableVibrate: true,
        vibrationPattern: BRIEF_VIBRATION_PATTERN,
      });
      await Notifications.setNotificationChannelAsync(QUIET_CHANNEL_ID, {
        name: i18n.t('alerts.regularChannelName'),
        importance: Notifications.AndroidImportance.LOW,
        sound: null,
        enableVibrate: false,
      });
      // The existing channels retain the user's ringtone/vibration settings
      // for native playback. Presentation must not trigger a second ringtone.
      await Notifications.setNotificationChannelAsync(AGENT_BANNER_CHANNEL_ID, {
        name: i18n.t('alerts.bannerChannelName'),
        importance: Notifications.AndroidImportance.HIGH,
        sound: null,
        enableVibrate: false,
      });
      const regularChannel = await Notifications.getNotificationChannelAsync(REGULAR_CHANNEL_ID);
      await Notifications.setNotificationChannelAsync(AGENT_PUSH_CHANNEL_ID, {
        name: i18n.t('alerts.regularChannelName'),
        importance: regularChannel?.importance === Notifications.AndroidImportance.NONE
          ? Notifications.AndroidImportance.NONE
          : Notifications.AndroidImportance.HIGH,
        sound: regularChannel?.sound === null ? null : 'default',
      });
    } catch (error) {
      recordNotificationFailure('error', 'notification-setup-failed', error, {
        stage: 'android-channels',
      });
      throw error;
    }
  }
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) {
      const request = Platform.OS !== 'android' || await new Promise<boolean>(resolve => {
        Alert.alert(i18n.t('settings.agentNotifications'), i18n.t('alerts.permissionBenefit'), [
          { text: i18n.t('alerts.notNow'), style: 'cancel', onPress: () => resolve(false) },
          { text: i18n.t('alerts.continue'), onPress: () => resolve(true) },
        ]);
      });
      if (request) await Notifications.requestPermissionsAsync();
    }
    setNotificationDeliveryAvailable(true);
  } catch (error) {
    recordNotificationFailure('error', 'notification-setup-failed', error, {
      stage: 'permissions',
    });
    throw error;
  }
}

function notificationBody(text: string, hostName?: string): string {
  return [hostName?.trim(), text.trim()].filter(Boolean).join(' · ');
}

function alertRequest(
  agent: AgentInfo,
  speak: boolean,
  target: AlertTarget,
  tabName: string | undefined,
  delivery: AgentAlertDelivery,
  persistentAlertTimeoutMs: number,
  context: AlertContext = {},
): LocalAlertRequest {
  const title = agentNotificationTitle(agent, tabName, ALERT_LABELS);
  return {
    ...target,
    tabId: agent.tab_id,
    runtime: runtimeFor(target.hostId),
    status: STATUS[agent.agent_status],
    sessionIdentity: JSON.stringify([
      agent.terminal_id,
      agent.agent_session
        ? [agent.agent_session.agent, agent.agent_session.source,
          agent.agent_session.kind, agent.agent_session.value]
        : null,
    ]),
    title,
    body: notificationBody(
      agent.title?.trim() || context.workspaceName?.trim() ||
        i18n.t('alerts.agentState', { status: agent.agent_status }),
      context.hostName,
    ),
    announcement: speak ? title : undefined,
    englishAnnouncement: speak && i18n.resolvedLanguage !== 'en'
      ? agentNotificationTitle(agent, tabName, ENGLISH_ALERT_LABELS)
      : undefined,
    language:
      {
        'zh-Hant': 'zh-TW',
        'zh-Hans': 'zh-CN',
        ja: 'ja-JP',
        es: 'es-ES',
        fr: 'fr-FR',
        en: 'en-US',
      }[i18n.resolvedLanguage || 'en'] || 'en-US',
    delivery: DELIVERY[delivery],
    persistentTimeoutMs: persistentAlertTimeoutMs,
    android: Platform.OS === 'android',
  };
}

/** A scheduled alert can still be blocked by a system channel. Verify the exact test in the OS list. */
export async function testNotificationPresented(paneId: string): Promise<boolean> {
  for (const delay of [0, 250, 500, 1000]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    const presented = await Notifications.getPresentedNotificationsAsync();
    if (presented.some(item => item.request.content.data?.paneId === paneId)) return true;
  }
  return false;
}

export function alertAgent(
  agent: AgentInfo,
  speak: boolean,
  target: AlertTarget,
  tabName?: string,
  delivery: AgentAlertDelivery = 'persistent',
  persistentAlertTimeoutMs = DEFAULT_PERSISTENT_ALERT_TIMEOUT_MS,
  context: AlertContext = {},
): Promise<void> {
  const owner = native();
  return runEffects(
    owner,
    owner.alert(
      alertRequest(
        agent,
        speak,
        target,
        tabName,
        delivery,
        persistentAlertTimeoutMs,
        context,
      ),
    ),
  );
}

/** Forward a native status transition; Rust decides admission, dismissal and mode. */
export function transitionAgentAlert(
  agent: AgentInfo | undefined,
  status: AgentStatus | null | undefined,
  target: AlertTarget,
  options: {
    enabled: boolean;
    afkMode?: boolean;
    previousStatus?: AgentStatus | null;
    speak: boolean;
    foreground: boolean;
    delivery: AgentAlertLevel;
    timeoutMs: number;
    tabName?: string;
    hostName?: string;
    workspaceName?: string;
  },
): Promise<void> {
  if (paneSuppressed(target.hostId, target.paneId)) return Promise.resolve();
  const owner = native();
  return runEffects(
    owner,
    owner.transition({
      ...target,
      runtime: runtimeFor(target.hostId),
      status: status ? STATUS[status] : undefined,
      enabled: options.enabled,
      afkMode: options.afkMode ?? false,
      previousStatus: options.previousStatus ? STATUS[options.previousStatus] : undefined,
      foreground: options.foreground,
      request: agent
        ? alertRequest(
            agent,
            options.speak,
            target,
            options.tabName,
            options.delivery,
            options.timeoutMs,
            options,
          )
        : undefined,
    }),
  );
}

async function dismissPresentedNotificationsMatching(
  matches: (data: Record<string, unknown>) => boolean,
): Promise<void> {
  if (typeof Notifications.getPresentedNotificationsAsync !== 'function') return;
  try {
    const presented = await Notifications.getPresentedNotificationsAsync();
    const ids = presented
      .filter(notification => {
        const data = notification.request.content.data;
        if (typeof data?.logicalId === 'string') {
          const current = latestToken.get(data.logicalId);
          if (current && current !== data.alertToken) return false;
        }
        return Boolean(data && typeof data === 'object' && matches(data));
      })
      .map(notification => notification.request.identifier);
    if (ids.length === 0) return;
    await Promise.all(ids.map(id => dismissAgentNotification(id)));
  } catch (error) {
    if (!isExpectedDismissalRace(error)) {
      recordNotificationFailure(
        'warn',
        'presented-notification-reconcile-failed',
        error,
        { stage: 'dismiss' },
      );
    }
  }
}

export async function dismissAgentAlerts(): Promise<void> {
  latestToken.clear();
  const owner = native();
  await Promise.all([
    runEffects(owner, owner.dismiss(new LocalAlertScope.All())),
    dismissPresentedNotificationsMatching(
      data => typeof data.hostId === 'string' && typeof data.paneId === 'string',
    ),
  ]);
}

export async function dismissAgentNotification(
  notificationId: string,
  tap?: { logicalId: string; token: string },
): Promise<void> {
  if (tap) {
    const current = latestToken.get(tap.logicalId);
    if (current && tap.token !== current) return;
    latestToken.delete(tap.logicalId);
  }
  await Promise.all([
    dismissPersistentAgentAlert(notificationId),
    Notifications.dismissNotificationAsync(notificationId),
  ]);
}

export async function dismissAgentAlertsForTab(
  hostId: string,
  tabId: string,
): Promise<void> {
  const owner = native();
  await Promise.all([
    runEffects(owner, owner.dismiss(new LocalAlertScope.Tab({ hostId, tabId }))),
    dismissPresentedNotificationsMatching(
      data => data.hostId === hostId && data.tabId === tabId,
    ),
  ]);
}

/** Suppress incoming alerts for a tab and dismiss any existing ones. */
export function suppressAgentAlertsForTab(
  token: string,
  hostId: string,
  tabId: string,
): () => void {
  const owner = native();
  reportBackgroundFailure(
    Promise.all([
      runEffects(
        owner,
        owner.setSuppression(token, new LocalAlertScope.Tab({ hostId, tabId })),
      ),
      dismissPresentedNotificationsMatching(
        data => data.hostId === hostId && data.tabId === tabId,
      ),
    ]).then(() => undefined),
    'tab-alert-suppression',
  );
  return () => {
    reportBackgroundFailure(
      runEffects(owner, owner.setSuppression(token, undefined)),
      'tab-alert-suppression-release',
    );
  };
}

/** Suppress incoming alerts for a pane while viewed and dismiss stale ones. */
export function suppressAgentAlertsForPane(
  token: string,
  hostId: string,
  paneId: string,
): () => void {
  const owner = native();
  const target = { hostId, paneId };
  suppressedPanes.set(token, target);
  reconcileSuppressedRoutes();
  reportBackgroundFailure(
    Promise.all([
      runEffects(
        owner,
        owner.setSuppression(token, new LocalAlertScope.Pane({ hostId, paneId })),
      ),
      dismissPresentedNotificationsMatching(
        data => data.hostId === hostId && data.paneId === paneId,
      ),
    ]).then(() => undefined),
    'pane-alert-suppression',
  );
  return () => {
    if (suppressedPanes.get(token) !== target) return;
    suppressedPanes.delete(token);
    reconcileSuppressedRoutes();
    reportBackgroundFailure(
      runEffects(owner, owner.setSuppression(token, undefined)),
      'pane-alert-suppression-release',
    );
  };
}

export async function dismissAgentAlertsForPane(
  hostId: string,
  paneId: string,
): Promise<void> {
  const owner = native();
  await Promise.all([
    runEffects(owner, owner.dismiss(new LocalAlertScope.Pane({ hostId, paneId }))),
    dismissPresentedNotificationsMatching(
      data => data.hostId === hostId && data.paneId === paneId,
    ),
  ]);
}

/**
 * Reconcile OS-presented notifications against the latest fresh host snapshot
 * so notifications orphaned across restarts or seen on another client close
 * preemptively.
 */
export async function reconcilePresentedAgentAlerts(
  hostId: string,
  agents: readonly AgentInfo[],
): Promise<void> {
  const byPane = new Map(agents.map(agent => [agent.pane_id, agent] as const));
  const owner = native();
  const seenPanes = agents
    .filter(agent => isCoreAgentSeen(agent))
    .map(agent => agent.pane_id);
  const dismissCoordinator = seenPanes.map(paneId =>
    runEffects(owner, owner.dismiss(new LocalAlertScope.Pane({ hostId, paneId }))),
  );
  const dismissOrphans = dismissPresentedNotificationsMatching(data => {
    if (typeof data.logicalId === 'string') {
      // A different transport may now own this same alert. A stale OS scan
      // cannot dismiss a replacement already scheduled for the terminal.
      if (stillActionable(data)) return false;
      if (data.hostId === hostId && typeof data.paneId === 'string' &&
          logicalPanes.get(paneKey(hostId, data.paneId))?.logicalId !== data.logicalId) return true;
      if (agents.some(agent => logicalPanes.get(paneKey(hostId, agent.pane_id))?.logicalId === data.logicalId)) {
        return true;
      }
    }
    if (data.hostId !== hostId || typeof data.paneId !== 'string') return false;
    const agent = byPane.get(data.paneId);
    if (!agent) return true;
    if (agent.agent_status === 'working' || agent.agent_status === 'unknown') {
      return true;
    }
    if (isCoreAgentSeen(agent)) return true;
    const recordedStatus =
      typeof data.status === 'string' ? data.status : undefined;
    if (recordedStatus && recordedStatus !== agent.agent_status) return true;
    return false;
  });
  await Promise.all([...dismissCoordinator, dismissOrphans]);
}

/** Snapshot identity and voice preferences also change without a status edge. */
export function retainAgentAlertSpeech(
  hostId: string,
  agents: AgentInfo[],
  speak: boolean,
): Promise<void> {
  const owner = native();
  return runEffects(
    owner,
    owner.retainSpeech(
      hostId,
      runtimeFor(hostId),
      agents.map(agent =>
        alertRequest(
          agent,
          speak,
          { hostId, paneId: agent.pane_id },
          undefined,
          'regular',
          DEFAULT_PERSISTENT_ALERT_TIMEOUT_MS,
        ),
      ),
    ),
  );
}

export function setAgentAlertSpeechEnabled(enabled: boolean): Promise<void> {
  const owner = native();
  return runEffects(owner, owner.setSpeechEnabled(enabled));
}

async function runEffects(
  owner: LocalAlertCoordinator,
  effects: LocalAlertEffect[],
): Promise<void> {
  const replacedNotification = effects.some(
    effect => effect.action.tag === LocalAlertAction_Tags.DismissNotification,
  );
  await Promise.all(
    effects.map(async effect => {
      // Yield before native TTS admission so an immediate dismissal can fence it.
      if (effect.action.tag === LocalAlertAction_Tags.Speak)
        await Promise.resolve();
      const admission = owner.beginEffect(effect.id);
      if (admission === LocalAlertEffectAdmission.Duplicate) return;
      let outcome: LocalAlertOutcome;
      let scheduleFailure: { error: unknown } | undefined;
      if (admission === LocalAlertEffectAdmission.Skip)
        outcome = new LocalAlertOutcome.Skipped();
      else {
        try {
          outcome = await performEffect(effect, replacedNotification);
        } catch (error) {
          outcome = new LocalAlertOutcome.Failed({
            message: error instanceof Error ? error.message : String(error),
          });
          recordEffectFailure(effect, error);
          if (effect.action.tag === LocalAlertAction_Tags.Schedule)
            scheduleFailure = { error };
        }
      }
      await runEffects(owner, owner.completeEffect(effect.id, outcome));
      if (scheduleFailure) throw scheduleFailure.error;
    }),
  );
}

async function performEffect(
  { action, id }: LocalAlertEffect,
  replacedNotification = false,
): Promise<LocalAlertOutcome> {
  switch (action.tag) {
    case LocalAlertAction_Tags.Speak:
      return new LocalAlertOutcome.Skipped();
    case LocalAlertAction_Tags.StopSpeech:
      break;
    case LocalAlertAction_Tags.Schedule: {
      const request = action.inner.request;
      const key = paneKey(request.hostId, request.paneId);
      const logical = logicalPanes.get(key)?.logicalId;
      const status = STATUS_NAME[request.status];
      if (logical) latestToken.set(logical, id);
      const current = () => logical
        ? latestToken.get(logical) === id && stillActionable({ logicalId: logical, status })
        : !suppressedRoutes.has(key);
      const route = paneRoutes.get(request.hostId)?.[request.paneId];
      const ownerHostId = route && profileIds.get(route.ownerSessionId);
      const regular = request.delivery === LocalAlertDelivery.Regular;
      const persistent = request.delivery === LocalAlertDelivery.Persistent;
      const silent = request.delivery === LocalAlertDelivery.Silent;
      const quietReplacement =
        silent &&
        (replacedNotification || request.status !== HerdrAgentStatus.Idle);
      const channelId = quietReplacement
        ? QUIET_CHANNEL_ID
        : silent
          ? SILENT_CHANNEL_ID
          : regular
            ? REGULAR_CHANNEL_ID
            : persistent
              ? PERSISTENT_CHANNEL_ID
              : BRIEF_CHANNEL_ID;
      if (Platform.OS === 'android') {
        const channel = await Notifications.getNotificationChannelAsync(channelId);
        if (channel?.importance === Notifications.AndroidImportance.NONE)
          return new LocalAlertOutcome.Skipped();
      }
      if (!current()) return new LocalAlertOutcome.Skipped();
      if (Platform.OS !== 'android' && !regular && !quietReplacement) {
        Vibration.vibrate();
      }
      const delivery: AgentAlertDelivery | 'silent' = silent
        ? 'silent'
        : regular
          ? 'regular'
          : persistent
            ? 'persistent'
            : 'brief';
      const content: Notifications.NotificationContentInput = {
        title: request.title,
        body: request.body,
        threadIdentifier: AGENT_NOTIFICATION_THREAD_ID,
        priority: quietReplacement
          ? Notifications.AndroidNotificationPriority.DEFAULT
          : Notifications.AndroidNotificationPriority.MAX,
        data: {
          hostId: request.hostId,
          paneId: request.paneId,
          ...(logical && { logicalId: logical, alertToken: id }),
          ...(ownerHostId && { ownerHostId, ownerPaneId: route.ownerPaneId }),
          tabId: request.tabId,
          status,
          [ALERT_LEVEL_DATA_KEY]: delivery,
          ...(quietReplacement ? { [QUIET_REPLACEMENT_DATA_KEY]: true } : {}),
        },
      };
      content.sound = false;
      if (quietReplacement) {
        // Non-escalating per-pane replacement updates the shade without buzzing.
      } else if (silent) content.vibrate = BRIEF_VIBRATION_PATTERN;
      else if (Platform.OS === 'android') {
        // Expo marks notifications with neither sound nor a vibration pattern
        // SILENT, which also suppresses heads-up banners. A zero-length pulse
        // avoids that flag without producing vibration, including before O.
        // The channel mutes system audio; native playback owns sound/vibration.
        content.vibrate = NO_VIBRATION_PATTERN;
      }
      const notificationId = await Notifications.scheduleNotificationAsync({
        ...(logical && { identifier: `saddle-agent:${logical}` }),
        content,
        trigger: {
          channelId:
            Platform.OS === 'android' && !silent
              ? AGENT_BANNER_CHANNEL_ID
              : channelId,
        },
      });
      if (logical && !current()) {
        if (!latestToken.has(logical) || latestToken.get(logical) === id) await dismissAgentNotification(notificationId);
        return new LocalAlertOutcome.Skipped();
      }
      if (!quietReplacement && !paneSuppressed(request.hostId, request.paneId) &&
          (Platform.OS === 'android' || Platform.OS === 'ios')) {
        await prepareSpokenAgentAlert(
          notificationId,
          channelId,
          persistent,
          silent || regular ? [] : persistent ? ALERT_VIBRATION_PATTERN : BRIEF_VIBRATION_PATTERN,
          id,
        ).catch(error => {
          if (!logical) throw error;
          // Expo already accepted this notification. Playback failure must
          // not roll back its delivery and ring again on the next route.
          recordNotificationFailure('warn', 'agent-alert-playback-failed', error, { stage: 'playback' });
        });
      }
      setNotificationDeliveryAvailable(true);
      if (logical) {
        deliveries.set(id, { logicalId: logical, identifier: notificationId });
        return new LocalAlertOutcome.Scheduled({ notificationId: id });
      }
      return new LocalAlertOutcome.Scheduled({ notificationId });
    }
    case LocalAlertAction_Tags.DismissNotification: {
      const token = action.inner.notificationId;
      const slot = deliveries.get(token);
      if (slot) {
        deliveries.delete(token);
        if (latestToken.has(slot.logicalId) && latestToken.get(slot.logicalId) !== token) break;
        // Runtime replacement retires a physical effect. A still-actionable
        // logical alert survives that change without another banner.
        if (activeAlerts.has(slot.logicalId) && !focusedTerminals.has(slot.logicalId)) break;
        latestToken.delete(slot.logicalId);
      }
      await dismissAgentNotification(slot?.identifier ?? token);
      break;
    }
    case LocalAlertAction_Tags.ArmPersistent:
      await armPersistentAgentAlert(
        deliveries.get(action.inner.notificationId)?.identifier ?? action.inner.notificationId,
        PERSISTENT_CHANNEL_ID,
        action.inner.timeoutMs,
      );
      break;
    case LocalAlertAction_Tags.DismissPersistent:
      await dismissPersistentAgentAlert(
        action.inner.notificationId ? deliveries.get(action.inner.notificationId)?.identifier ?? action.inner.notificationId : undefined,
      );
      break;
  }
  return new LocalAlertOutcome.Done();
}

function recordEffectFailure(effect: LocalAlertEffect, error: unknown): void {
  switch (effect.action.tag) {
    case LocalAlertAction_Tags.Schedule:
      setNotificationDeliveryAvailable(false);
      recordNotificationFailure(
        'error',
        'agent-notification-schedule-failed',
        error,
        { stage: 'schedule' },
      );
      break;
    case LocalAlertAction_Tags.ArmPersistent:
      setNotificationDeliveryAvailable(false);
      recordNotificationFailure(
        'error',
        'persistent-agent-alert-arm-failed',
        error,
        { stage: 'background-monitoring' },
      );
      break;
    case LocalAlertAction_Tags.Speak:
      recordNotificationFailure('warn', 'agent-alert-speech-failed', error, {
        stage: 'speech-playback',
      });
      break;
    case LocalAlertAction_Tags.StopSpeech:
      recordNotificationFailure(
        'warn',
        'agent-alert-speech-stop-failed',
        error,
        { stage: 'speech-playback' },
      );
      break;
    case LocalAlertAction_Tags.DismissNotification:
      if (!isExpectedDismissalRace(error))
        recordNotificationFailure(
          'warn',
          'notification-dismiss-failed',
          error,
          { stage: 'dismiss' },
        );
      break;
    case LocalAlertAction_Tags.DismissPersistent:
      if (!isExpectedDismissalRace(error))
        recordNotificationFailure(
          'warn',
          'persistent-agent-alert-dismiss-failed',
          error,
          { stage: 'dismiss' },
        );
      break;
  }
}

function isExpectedDismissalRace(error: unknown): boolean {
  const candidate =
    error && typeof error === 'object'
      ? (error as { code?: unknown; message?: unknown })
      : null;
  if (
    candidate?.code === 'ERR_NOTIFICATION_NOT_FOUND' ||
    candidate?.code === 'E_NOTIFICATION_NOT_FOUND'
  )
    return true;
  return (
    typeof candidate?.message === 'string' &&
    /already (?:dismissed|removed)|not found|does not exist/i.test(
      candidate.message,
    )
  );
}

function recordNotificationFailure(
  level: 'warn' | 'error',
  event: string,
  error: unknown,
  details: Readonly<Record<string, string>>,
): void {
  recordOperationalDiagnostic(level, 'Notification', event, {
    ...details,
    ...operationalErrorDetails(error),
  });
}
