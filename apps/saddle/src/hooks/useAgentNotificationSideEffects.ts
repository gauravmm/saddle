import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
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

  // Route changes can arrive on another connection without a status edge.
  // Handle them before delivery, even while React is rendering an older view.
  const lastAlert = useRef(new Map<string, { source: string; turn: string; status: string }>());
  const routeRevision = useRef(-1);
  const syncRoutes = useCallback((view: SessionRuntimeStore['state']) => {
    if (view.revision < routeRevision.current) return;
    routeRevision.current = view.revision;
    updateAgentAlertRoutes(view.sessions);
    if (lastAlert.current.size) {
      const live = new Set<string>();
      for (const session of view.sessions) {
        for (const agent of session.hostState?.snapshot?.agents ?? []) {
          live.add(ownerKey(session, agent.pane_id));
        }
      }
      for (const key of lastAlert.current.keys()) if (!live.has(key)) lastAlert.current.delete(key);
    }
  }, []);
  useLayoutEffect(() => {
    if (state.revision > routeRevision.current) syncRoutes(state);
  }, [state, syncRoutes]);

  return useCallback(
    ({ view, sessionId, hostName, fresh, transitions }: AgentStateChange): void => {
      syncRoutes(view);
      const session = view.sessions.find(item => item.id === sessionId);
      const snapshot = session?.hostState?.snapshot;
      if (!fresh || !snapshot || session.hostState?.freshness !== 'fresh' ||
          session.connectionStatus !== 'ready' || view.revision < routeRevision.current) return;
      const foreground = AppState.currentState === 'active';
      const herdForeground = foreground && herdVisibleRef.current;

      const agents = snapshot.agents.filter(agent => session.paneRoutes?.[agent.pane_id]?.selected !== false);
      const signature = JSON.stringify(agents.map(item => [item.pane_id, item.agent_status, isCoreAgentSeen(item)]));
      if (lastReconciledSignatureRef.current.get(sessionId) !== signature) {
        lastReconciledSignatureRef.current.set(sessionId, signature);
        reportBackgroundFailure(
          reconcilePresentedAgentAlerts(sessionId, agents),
          'agent-alert-reconcile',
        );
      }

      for (const transition of transitions) {
        const { paneId, current: status } = transition;
        const route = session.paneRoutes?.[paneId];
        if (route?.selected === false) continue;
        const agent = agents.find(item => item.pane_id === paneId);
        if (!agent || status !== agent.agent_status) continue;
        const ownerSession = route && view.sessions.find(item => item.id === route.ownerSessionId);
        const owner = ownerSession && sessionProfilesRef.current.get(ownerSession.hostId);
        const finishedWorking =
          transition.previous === 'working' && status === 'idle';
        const wouldAlert =
          (finishedWorking || status === 'blocked' || status === 'done') &&
          !isCoreAgentSeen(agent);

        // A gateway can report the same turn one event later than the direct
        // link. Keep normal same-source transitions under native alert policy.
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
            previousStatus: transition.previous,
            revision: transition.revision,
          });
          continue;
        }

        reportBackgroundFailure(
          transitionAgentAlert(
            agent,
            isCoreAgentSeen(agent) ? 'idle' : status,
            { hostId: sessionId, paneId },
            {
              enabled: alertsEnabledRef.current && !isCoreAgentSeen(agent),
              afkMode: afkModeRef.current,
              previousStatus: isCoreAgentSeen(agent) ? undefined : transition.previous,
              speak: false,
              foreground,
              delivery: agentAlertLevelRef.current,
              timeoutMs: persistentAlertDurationSecondsRef.current * 1_000,
              tabName: tabNameForAgent(agent, snapshot.tabs),
              hostName: owner?.name.trim() || owner?.host || hostName,
              workspaceName: snapshot.workspaces.find(
                workspace => workspace.workspace_id === agent.workspace_id,
              )?.label,
            },
          ),
          'agent-alert-transition',
        );
        recordNetworkDiagnostic('info', 'agent-status-state-change', {
          sessionId,
          paneId,
          status,
          previousStatus: transition.previous,
          revision: transition.revision,
        });
      }
    },
    [sessionProfilesRef, syncRoutes],
  );
}

export function useAgentNotificationNavigation({
  notifications,
  navigationReady,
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
  ) => void;
}): void {
  const pending = useRef<{ id: string; token: number } | null>(null);
  const attached = useRef(true);
  useEffect(() => {
    attached.current = true;
    return () => { attached.current = false; };
  }, []);
  const openNotificationTarget = useEffectEvent(async () => {
    if (!notifications.response) return;
    const requested = parseAgentNotificationTarget(
      notifications.response,
      Notifications.DEFAULT_ACTION_IDENTIFIER,
    );
    if (!requested || notifications.wasHandled(requested.notificationId)
      || (pending.current?.id === requested.notificationId && navigation.notificationCurrent(pending.current.token))) return;
    beginNotificationNavigation(requested);
    const token = navigation.beginNotification(requested);
    hosts.closeEditor();
    pending.current = { id: requested.notificationId, token };
    appCore.connectionCore.prioritizeNotificationHost(requested.hostId);
    const started = Date.now();
    const checkNavigation = () => {
      if (!attached.current || !navigation.notificationCurrent(token)) throw new Error('Notification navigation superseded');
    };
    const prepare = async (target: AgentNotificationTarget) => {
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
        checkNavigation();
        if (!runtimeCurrent() || (generation !== undefined && (native?.status().generation !== generation || native.status().state !== 'connected'))) throw new Error(notificationNavigationErrors.connectionChanged);
      };
      const resolved = await restoreAgentNotificationTarget({
        target,
        getState,
        checkCurrent,
        ensureReady: async () => {
          await appCore.connectionCore.waitConnection(target.hostId);
          checkNavigation();
          runtime = runtimesRef.current.get(target.hostId);
          native = runtime?.client.activeNative ?? null;
          if (!runtimeCurrent()) {
            const ready = await connect(host, { loadSavedCredential: true, persistProfile: false, reuseRuntime: false,
              activateSession: false, navigate: false, promptForUnknownHosts: true });
            checkNavigation();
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
      // A reconnect can change the winning route during any connection or
      // refresh wait. Revalidate the new runtime before opening, even if
      // the old one still has a fresh copy of the same pane.
      let previousHost = requested.hostId;
      for (let attempt = 0; attempt < 3; attempt++) {
        const target = routeAgentNotification(getState(), requested);
        if (target.hostId !== previousHost) appCore.connectionCore.prioritizeNotificationHost(target.hostId);
        previousHost = target.hostId;
        const routeChanged = () => {
          checkNavigation();
          const latest = routeAgentNotification(getState(), requested);
          return latest.hostId !== target.hostId || latest.paneId !== target.paneId;
        };
        let prepared;
        try {
          prepared = await prepare(target);
        } catch (error) {
          if (routeChanged()) continue;
          throw error;
        }
        if (routeChanged()) continue;
        const { resolved, checkCurrent, incarnation } = prepared;
        checkCurrent();
        hosts.closeEditor();
        hosts.setError(null);
        notificationTerminalSelected(resolved.sessionId, resolved.pane.terminal_id, incarnation);
        openPaneTerminal(resolved.sessionId, resolved.pane, true);
        const terminal = getState().sessions.find(session => session.id === resolved.sessionId)
          ?.terminalRail.terminals.find(item => item.terminalId === resolved.pane.terminal_id);
        if (terminal?.status === 'connected') notificationTerminalReady(resolved.sessionId, resolved.pane.terminal_id, incarnation);
        notifications.consume(target.notificationId);
        recordNetworkDiagnostic('info', 'notification-terminal-selected', { ...target, terminalId: resolved.pane.terminal_id, elapsedMs: Date.now() - started });
        return;
      }
      throw new Error(notificationNavigationErrors.connectionChanged);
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
