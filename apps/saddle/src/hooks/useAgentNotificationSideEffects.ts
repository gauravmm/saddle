import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { AppSessionProjection, RuntimeAgentStatusTransition } from 'react-native-saddle-ssh';

import type { HostManagementController } from './useHostManagement';
import type { useAgentNotifications } from './useAgentNotifications';
import type { SessionRuntimeStore } from './sessionRuntimeTypes';
import type { ConnectOptions, LiveRuntime } from './sessionRuntimeTypes';
import type { AppNavigationController } from './useAppNavigation';
import { credentialTransactions, nativeHost } from '../services/credentialTransactions';
import { beginNotificationNavigation, notificationNavigationFailed, notificationTerminalReady, notificationTerminalSelected } from '../services/notificationNavigationDiagnostics';
import { ForegroundOpen } from '../lib/terminalAdmission';
import { TerminalAlertHistory } from '../services/terminalAlertHistory';
import { tabNameForAgent } from '../lib/agentStatusEvents';
import {
  type AgentNotificationTarget,
  parseAgentNotificationTarget,
  notificationNavigationErrors,
  restoreAgentNotificationTarget,
  routeAgentNotification,
} from '../lib/notificationNavigation';
import {
  dismissAgentAlertsForPane,
  isCoreAgentSeen,
  reconcilePresentedAgentAlerts,
  updateAgentAlertRoutes,
  transitionAgentAlert,
} from '../services/alerts';
import { reportBackgroundFailure } from '../services/backgroundOperations';
import {
  defaultDevicePreferences,
  type AgentAlertLevel,
} from '../services/devicePreferences';
import { recordNetworkDiagnostic } from '../services/networkDiagnostics';
import type { PaneInfo } from '../types';

function ownerKey(session: AppSessionProjection, paneId: string) {
  const route = session.paneRoutes?.[paneId];
  return JSON.stringify([route?.ownerSessionId ?? session.id, route?.ownerPaneId ?? paneId]);
}

interface AgentStateChange {
  view: SessionRuntimeStore['state'];
  sessionId: string;
  hostName: string;
  fresh: boolean;
  transitions: RuntimeAgentStatusTransition[];
}

export function useAgentNotificationSideEffects({
  state,
  sessionProfilesRef,
  alertsEnabled,
  afkMode,
  agentAlertLevel,
  persistentAlertDurationSeconds,
  herdVisible = false,
}: {
  state: SessionRuntimeStore['state'];
  sessionProfilesRef: SessionRuntimeStore['sessionProfilesRef'];
  alertsEnabled: boolean;
  afkMode: boolean;
  agentAlertLevel: AgentAlertLevel;
  persistentAlertDurationSeconds: number;
  herdVisible?: boolean;
}) {
  const alertsEnabledRef = useRef(alertsEnabled);
  const afkModeRef = useRef(afkMode);
  const agentAlertLevelRef = useRef(defaultDevicePreferences.agentAlertLevel);
  const persistentAlertDurationSecondsRef = useRef(
    defaultDevicePreferences.persistentAlertDurationSeconds,
  );
  const herdVisibleRef = useRef(herdVisible);
  const lastReconciledSignatureRef = useRef(new Map<string, string>());
  alertsEnabledRef.current = alertsEnabled;
  afkModeRef.current = afkMode;
  agentAlertLevelRef.current = agentAlertLevel;
  persistentAlertDurationSecondsRef.current = persistentAlertDurationSeconds;
  herdVisibleRef.current = herdVisible;

  const history = useRef<TerminalAlertHistory | null>(null);
  const pendingEdges = useRef(new Map<string, RuntimeAgentStatusTransition>());
  const latest = useRef<SessionRuntimeStore['state'] | null>(null);
  const lastAlert = useRef(new Map<string, { source: string; turn: string; status: string }>());

  // Re-evaluate every selected source, including when a different connection
  // is the only one reporting a change. An attached stream has no bearing on
  // which source supplies notifications.
  const syncRoutes = useCallback((view: SessionRuntimeStore['state'], event?: AgentStateChange) => {
    if (latest.current && view.revision < latest.current.revision) return;
    latest.current = view;
    updateAgentAlertRoutes(view.sessions);
    const foreground = AppState.currentState === 'active';
    const herdForeground = foreground && herdVisibleRef.current;
    const handled = new Set<string>();
    const live = new Set<string>();
    for (const session of view.sessions) {
      const sessionId = session.id;
      const snapshot = session.hostState?.snapshot;
      if (!snapshot) continue;
      const current = sessionId === event?.sessionId ? event : undefined;
      for (const agent of snapshot.agents) live.add(ownerKey(session, agent.pane_id));
      if (session.hostState?.freshness !== 'fresh' || session.connectionStatus !== 'ready' ||
          current?.fresh === false || (!current && !session.terminalRoutes)) continue;
      const agents = snapshot.agents.filter(agent =>
        session.paneRoutes?.[agent.pane_id]?.selected !== false &&
        (!session.terminalRoutes || session.terminalRoutes[agent.pane_id]?.eligible));
      const signature = JSON.stringify(agents.map(item => [
        item.pane_id, item.agent_status, isCoreAgentSeen(item), session.terminalRoutes?.[item.pane_id]?.logicalId,
      ]));
      if (lastReconciledSignatureRef.current.get(sessionId) !== signature) {
        lastReconciledSignatureRef.current.set(sessionId, signature);
        reportBackgroundFailure(reconcilePresentedAgentAlerts(sessionId, agents), 'agent-alert-reconcile');
      }

      for (const agent of agents) {
        const { pane_id: paneId, agent_status: status } = agent;
        let transition = current?.transitions.find(item => item.paneId === paneId && item.current === status);
        const logical = session.terminalRoutes?.[paneId]?.logicalId;
        if (logical) {
          if (handled.has(logical)) continue;
          handled.add(logical);
          // Retain the exact edge while loading the dismissal history. Only
          // replay it against the same live source, terminal, generation and turn.
          if (!history.current || pendingEdges.current.size) {
            const key = JSON.stringify([logical, sessionId, paneId, session.hostState.connectionGeneration,
              agent.state_labels?.['hc.turn'], status]);
            if (!history.current) {
              if (transition) pendingEdges.current.set(key, transition);
              continue;
            }
            transition ??= pendingEdges.current.get(key);
          }
          if (!history.current.observe(logical, sessionId, agent, !!transition)) continue;
        }
        const route = session.paneRoutes?.[paneId];
        const ownerSession = route && view.sessions.find(item => item.id === route.ownerSessionId);
        const owner = sessionProfilesRef.current.get((ownerSession ?? session).hostId);
        const finishedWorking = transition?.previous === 'working' && status === 'idle';
        const wouldAlert = (finishedWorking || status === 'blocked' || status === 'done') && !isCoreAgentSeen(agent);
        if (logical) {
          if (!transition && !wouldAlert) continue;
        } else {
          // Legacy hosts can only establish continuity through a real edge.
          if (!transition) continue;
          const key = ownerKey(session, paneId);
          const turn = agent.state_labels?.['hc.turn'];
          if (wouldAlert && turn && /^[1-9]\d*$/.test(turn)) {
            const prior = lastAlert.current.get(key);
            const source = JSON.stringify([sessionId, paneId]);
            lastAlert.current.set(key, { source, turn, status });
            if (prior && prior.source !== source && prior.turn === turn && prior.status === status) continue;
          } else {
            lastAlert.current.delete(key);
          }
        }
        if (!wouldAlert) {
          reportBackgroundFailure(
            dismissAgentAlertsForPane(sessionId, paneId),
            'agent-alert-dismiss-stale',
          );
        } else if (herdForeground) {
          // Suppress new alerts while the user is actively viewing the Herd feed.
          recordNetworkDiagnostic('info', 'agent-status-state-change', {
            sessionId,
            paneId,
            status,
            previousStatus: transition?.previous,
            revision: transition?.revision,
          });
          continue;
        }

        const operation = transitionAgentAlert(
          agent,
          isCoreAgentSeen(agent) ? 'idle' : status,
          { hostId: sessionId, paneId },
          {
            enabled: alertsEnabledRef.current && !isCoreAgentSeen(agent),
            afkMode: afkModeRef.current,
            previousStatus: isCoreAgentSeen(agent) ? undefined : transition?.previous,
            speak: false,
            foreground,
            delivery: agentAlertLevelRef.current,
            timeoutMs: persistentAlertDurationSecondsRef.current * 1_000,
            tabName: tabNameForAgent(agent, snapshot.tabs),
            hostName: owner?.name.trim() || owner?.host || current?.hostName,
            workspaceName: snapshot.workspaces.find(
              workspace => workspace.workspace_id === agent.workspace_id,
            )?.label,
          },
        );
        reportBackgroundFailure(
          logical && wouldAlert && history.current ? history.current.trackSchedule(logical, operation) : operation,
          'agent-alert-transition',
        );
        recordNetworkDiagnostic('info', 'agent-status-state-change', {
          sessionId,
          paneId,
          status,
          previousStatus: transition?.previous,
          revision: transition?.revision,
        });
      }
    }
    for (const key of lastAlert.current.keys()) if (!live.has(key)) lastAlert.current.delete(key);
  }, [sessionProfilesRef]);

  useLayoutEffect(() => {
    if (!latest.current || state.revision > latest.current.revision) syncRoutes(state);
  }, [state, syncRoutes]);

  useEffect(() => {
    let active = true;
    const restored = new TerminalAlertHistory();
    const read = restored.load();
    reportBackgroundFailure(read, 'terminal-alert-history-load');
    const resume = () => {
      if (!active) return;
      history.current = restored;
      if (latest.current) syncRoutes(latest.current);
      pendingEdges.current.clear();
    };
    reportBackgroundFailure(read.then(resume, resume), 'terminal-alert-history-resume');
    return () => { active = false; };
  }, [syncRoutes]);

  return useCallback((event: AgentStateChange) => syncRoutes(event.view, event), [syncRoutes]);
}

export function useAgentNotificationNavigation({
  notifications,
  navigationReady,
  revision,
  appCore,
  navigation,
  getState,
  hosts,
  openPaneTerminal,
  connect,
  runtimesRef,
}: {
  notifications: ReturnType<typeof useAgentNotifications>;
  navigationReady: boolean;
  revision?: number;
  appCore: SessionRuntimeStore['appCore'];
  navigation: AppNavigationController;
  getState: SessionRuntimeStore['getState'];
  hosts: HostManagementController;
  connect: (host: import('../types').HostProfile, options: ConnectOptions) => Promise<boolean>;
  runtimesRef: SessionRuntimeStore['runtimesRef'];
  openPaneTerminal: (
    sessionId: string,
    pane: PaneInfo,
    focusAgent?: boolean,
    expectedLogicalId?: string | null,
  ) => boolean;
}): void {
  const pending = useRef<{ id: string; token: number } | null>(null);
  const [opening] = useState(() => new ForegroundOpen());
  const attached = useRef(true);
  useLayoutEffect(() => {
    if (pending.current && !navigation.notificationCurrent(pending.current.token)) opening.cancel();
    else opening.changed();
  }, [opening, revision, navigation]);
  useEffect(() => {
    attached.current = true;
    return () => { attached.current = false; opening.cancel(); };
  }, [opening]);
  const openNotificationTarget = useEffectEvent(async () => {
    if (!notifications.response) return;
    const requested = parseAgentNotificationTarget(
      notifications.response,
      Notifications.DEFAULT_ACTION_IDENTIFIER,
    );
    if (!requested || notifications.wasHandled(requested.notificationId)
      || (pending.current?.id === requested.notificationId && navigation.notificationCurrent(pending.current.token))) return;
    opening.cancel();
    beginNotificationNavigation(requested);
    const token = navigation.beginNotification(requested);
    hosts.closeEditor();
    pending.current = { id: requested.notificationId, token };
    let priority = requested.ownerHostId ?? requested.hostId;
    appCore.connectionCore.prioritizeNotificationHost(priority);
    const started = Date.now();
    const checkNavigation = () => {
      if (!attached.current || !navigation.notificationCurrent(token)) throw new Error('Notification navigation superseded');
    };
    const prepare = async (target: AgentNotificationTarget, signal: AbortSignal) => {
      const checkAttempt = () => {
        checkNavigation();
        if (signal.aborted) throw new Error(notificationNavigationErrors.connectionChanged);
      };
      if (target.hostId !== priority) {
        priority = target.hostId;
        appCore.connectionCore.prioritizeNotificationHost(priority);
      }
      const host = hosts.getHosts().find(item => item.id === target.hostId);
      if (!host) throw new Error('This notification belongs to a removed host');
      let runtime: LiveRuntime | undefined;
      let native: LiveRuntime['client']['activeNative'];
      let generation: bigint | undefined;
      const runtimeCurrent = () => Boolean(runtime && native
        && runtimesRef.current.get(target.hostId) === runtime
        && runtime.client.activeNative === native
        && appCore.connectionCore.notificationRuntimeCurrent(nativeHost(host), nativeHost(runtime.profile), BigInt(native.runtimeIncarnation), credentialTransactions.native));
      const checkCurrent = () => {
        checkAttempt();
        if (!runtimeCurrent() || (generation !== undefined && (native?.status().generation !== generation || native.status().state !== 'connected'))) throw new Error(notificationNavigationErrors.connectionChanged);
      };
      const resolved = await restoreAgentNotificationTarget({
        target,
        getState,
        checkCurrent,
        ensureReady: async () => {
          await appCore.connectionCore.waitConnection(target.hostId);
          checkAttempt();
          runtime = runtimesRef.current.get(target.hostId);
          native = runtime?.client.activeNative ?? null;
          if (!runtimeCurrent()) {
            const ready = await connect(host, { loadSavedCredential: true, persistProfile: false, reuseRuntime: false,
              activateSession: false, navigate: false, signal, promptForUnknownHosts: !target.logicalId && !target.ownerHostId });
            checkAttempt();
            // Another startup/UI caller may have claimed admission first.
            if (!ready) await appCore.connectionCore.waitConnection(target.hostId);
            runtime = runtimesRef.current.get(target.hostId);
            native = runtime?.client.activeNative ?? null;
          }
          checkCurrent();
          if (!native) throw new Error(notificationNavigationErrors.unavailable);
          if (native.status().state !== 'connected') {
            await native.recover(true, 'notification target opened');
            checkCurrent();
          }
          generation = native.status().generation;
          checkCurrent();
        },
        refresh: async () => {
          checkCurrent();
          if (!runtime) throw new Error(notificationNavigationErrors.unavailable);
          const state = await runtime.client.refreshHostState();
          checkCurrent();
          runtime.acceptHostState(state);
        },
      });
      checkCurrent();
      return { resolved, checkCurrent, incarnation: String(native!.runtimeIncarnation) };
    };
    try {
      await appCore.connectionCore.waitSessionInitialization();
      checkNavigation();
      await opening.run(
        () => {
          checkNavigation();
          return routeAgentNotification(getState(), requested);
        },
        prepare,
        (target, { resolved, checkCurrent, incarnation }) => {
          checkCurrent();
          hosts.closeEditor();
          hosts.setError(null);
          if (!openPaneTerminal(resolved.sessionId, resolved.pane, true, target.logicalId ?? null)) {
            throw new Error(notificationNavigationErrors.connectionChanged);
          }
          notificationTerminalSelected(resolved.sessionId, resolved.pane.terminal_id, incarnation);
          const terminal = getState().sessions.find(session => session.id === resolved.sessionId)
            ?.terminalRail.terminals.find(item => item.terminalId === resolved.pane.terminal_id);
          if (terminal?.status === 'connected') notificationTerminalReady(resolved.sessionId, resolved.pane.terminal_id, incarnation);
          notifications.consume(target.notificationId);
          recordNetworkDiagnostic('info', 'notification-terminal-selected', { ...target, terminalId: resolved.pane.terminal_id, elapsedMs: Date.now() - started });
        },
      );
    } catch (error) {
      if (attached.current && navigation.notificationCurrent(token)) {
        navigation.failNotification(token, String(error));
        notificationNavigationFailed(requested.notificationId);
        notifications.consume(requested.notificationId);
        recordNetworkDiagnostic('warn', 'notification-navigation-failed', { ...requested, elapsedMs: Date.now() - started, error: String(error) });
      }
    } finally {
      if (pending.current?.token === token) pending.current = null;
    }
  });

  useLayoutEffect(() => {
    if (!navigationReady || !notifications.response) return;
    reportBackgroundFailure(
      openNotificationTarget(),
      'notification-navigation',
    );
  }, [notifications.response, navigationReady]);
}
