import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import { AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import type { RuntimeAgentStatusTransition } from 'react-native-saddle-ssh';

import type { HostManagementController } from './useHostManagement';
import type { useAgentNotifications } from './useAgentNotifications';
import type { SessionRuntimeStore } from './sessionRuntimeTypes';
import type { ConnectOptions, LiveRuntime } from './sessionRuntimeTypes';
import type { AppNavigationController } from './useAppNavigation';
import { credentialTransactions, nativeHost } from '../services/credentialTransactions';
import { beginNotificationNavigation, notificationNavigationFailed, notificationTerminalReady, notificationTerminalSelected } from '../services/notificationNavigationDiagnostics';
import { tabNameForAgent } from '../lib/agentStatusEvents';
import {
  parseAgentNotificationTarget,
  notificationNavigationErrors,
  restoreAgentNotificationTarget,
} from '../lib/notificationNavigation';
import {
  dismissAgentAlertsForPane,
  isCoreAgentSeen,
  reconcilePresentedAgentAlerts,
  transitionAgentAlert,
} from '../services/alerts';
import { reportBackgroundFailure } from '../services/backgroundOperations';
import {
  defaultDevicePreferences,
  type AgentAlertLevel,
} from '../services/devicePreferences';
import { recordNetworkDiagnostic } from '../services/networkDiagnostics';
import type { HerdrSnapshot, PaneInfo } from '../types';

interface AgentStateChange {
  sessionId: string;
  hostName: string;
  snapshot: HerdrSnapshot;
  fresh: boolean;
  transitions: RuntimeAgentStatusTransition[];
}

export function useAgentNotificationSideEffects({
  alertsEnabled,
  afkMode,
  agentAlertLevel,
  persistentAlertDurationSeconds,
  herdVisible = false,
}: {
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

  return useCallback(
    ({ sessionId, hostName, snapshot, fresh, transitions }: AgentStateChange): void => {
      const foreground = AppState.currentState === 'active';
      const herdForeground = foreground && herdVisibleRef.current;

      if (fresh) {
        const signature = snapshot.agents
          .map(
            item =>
              `${item.pane_id}:${item.agent_status}:${isCoreAgentSeen(item) ? '1' : '0'}`,
          )
          .sort()
          .join('|');
        if (lastReconciledSignatureRef.current.get(sessionId) !== signature) {
          lastReconciledSignatureRef.current.set(sessionId, signature);
          reportBackgroundFailure(
            reconcilePresentedAgentAlerts(sessionId, snapshot.agents),
            'agent-alert-reconcile',
          );
        }
      }

      for (const transition of transitions) {
        const { paneId, current: status } = transition;
        const agent = snapshot.agents.find(item => item.pane_id === paneId);
        const finishedWorking =
          transition.previous === 'working' && status === 'idle';
        const wouldAlert =
          (finishedWorking || status === 'blocked' || status === 'done') &&
          !isCoreAgentSeen(agent);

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
              tabName: agent
                ? tabNameForAgent(agent, snapshot.tabs)
                : undefined,
              hostName,
              workspaceName: snapshot.workspaces.find(
                workspace => workspace.workspace_id === agent?.workspace_id,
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
    [],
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
    const target = parseAgentNotificationTarget(
      notifications.response,
      Notifications.DEFAULT_ACTION_IDENTIFIER,
    );
    if (!target || notifications.wasHandled(target.notificationId)
      || (pending.current?.id === target.notificationId && navigation.notificationCurrent(pending.current.token))) return;
    beginNotificationNavigation(target);
    const token = navigation.beginNotification(target);
    hosts.closeEditor();
    pending.current = { id: target.notificationId, token };
    appCore.connectionCore.prioritizeNotificationHost(target.hostId);
    const started = Date.now();
    const checkNavigation = () => {
      if (!attached.current || !navigation.notificationCurrent(token)) throw new Error('Notification navigation superseded');
    };
    try {
      await appCore.connectionCore.waitSessionInitialization();
      checkNavigation();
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
      hosts.closeEditor();
      hosts.setError(null);
      const incarnation = String(native!.runtimeIncarnation);
      notificationTerminalSelected(resolved.sessionId, resolved.pane.terminal_id, incarnation);
      openPaneTerminal(resolved.sessionId, resolved.pane, true);
      const terminal = getState().sessions.find(session => session.id === resolved.sessionId)
        ?.terminalRail.terminals.find(item => item.terminalId === resolved.pane.terminal_id);
      if (terminal?.status === 'connected') notificationTerminalReady(resolved.sessionId, resolved.pane.terminal_id, incarnation);
      notifications.consume(target.notificationId);
      recordNetworkDiagnostic('info', 'notification-terminal-selected', { ...target, terminalId: resolved.pane.terminal_id, elapsedMs: Date.now() - started });
    } catch (error) {
      if (attached.current && navigation.notificationCurrent(token)) {
        navigation.failNotification(token, String(error));
        notificationNavigationFailed(target.notificationId);
        notifications.consume(target.notificationId);
        recordNetworkDiagnostic('warn', 'notification-navigation-failed', { ...target, elapsedMs: Date.now() - started, error: String(error) });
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
