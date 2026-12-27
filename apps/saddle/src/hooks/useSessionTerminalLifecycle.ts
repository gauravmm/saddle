import type { LauncherChoice } from '../services/sessionLauncher';
import { bestEffortCleanup } from '../services/backgroundOperations';
import { browserRegistry } from '../browser/registry';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { HostRuntimeConnection, RuntimeTabCreationResult } from 'react-native-saddle-ssh';
import type { TFunction } from 'i18next';

import type { AppNavigationController } from './useAppNavigation';
import type { useTerminalSessions } from './useTerminalSessions';
import type { LiveRuntime, SessionRuntimeStore } from './sessionRuntimeTypes';
import { findLiveHostSession, sessionSnapshot } from '../liveHostSessions';
import { admitPane } from '../lib/terminalAdmission';
import { launchFolder } from '../lib/herdrCreationFlows';
import {
  terminalRendererKey,
  type TerminalRenderTarget,
} from '../lib/terminalRenderer';
import type { AgentInfo, PaneInfo } from '../types';
import { AgentPreferencesStorage } from '../services/agentPreferences';
import { reportBackgroundFailure } from '../services/backgroundOperations';

export function closeSessionTerminal(
  runtime: LiveRuntime | undefined,
  terminals: ReturnType<typeof useTerminalSessions>,
  sessionId: string,
  terminalId: string,
) {
  bestEffortCleanup(browserRegistry.closeTerminal(sessionId, terminalId));
  runtime?.client.terminal.closeTerminalBridge(terminalId);
  terminals.close(sessionId, terminalId);
}

export function useSessionTerminalLifecycle({
  state,
  getState,
  appCore,
  commitAppCore,
  runtimesRef,
  terminals,
  navigation,
  select,
  scheduleReconnect,
  t,
}: SessionRuntimeStore & {
  terminals: ReturnType<typeof useTerminalSessions>;
  navigation: AppNavigationController;
  select: (sessionId: string) => void;
  scheduleReconnect: (sessionId: string, cause: unknown) => void;
  t: TFunction;
}) {
  const preferencesStorage = useRef(new AgentPreferencesStorage());
  const restoredPreferences = useRef(new WeakSet<HostRuntimeConnection>());
  const publishControls = useCallback(() => {
    commitAppCore(appCore.view());
  }, [appCore, commitAppCore]);

  useEffect(() => {
    let cancelled = false;
    for (const session of state.sessions) {
      const native = runtimesRef.current.get(session.id)?.client.activeNative;
      if (!native || restoredPreferences.current.has(native)) continue;
      reportBackgroundFailure(
        (async () => {
          await preferencesStorage.current.load(session.hostId, native);
          if (
            cancelled ||
            runtimesRef.current.get(session.id)?.client.activeNative !== native
          )
            return;
          restoredPreferences.current.add(native);
          publishControls();
          await preferencesStorage.current.save(session.hostId, native);
        })(),
        'agent-preferences-restore',
      );
    }
    return () => {
      cancelled = true;
    };
  }, [state.sessions, runtimesRef, publishControls]);

  const requireRuntime = useCallback(
    (sessionId: string) => {
      const runtime = runtimesRef.current.get(sessionId);
      if (!runtime) throw new Error(t('app.hostSessionUnavailable'));
      return runtime;
    },
    [runtimesRef, t],
  );

  const captureRuntime = useCallback(
    (sessionId: string) => {
      const runtime = requireRuntime(sessionId).client.native;
      const generation = runtime.status().generation;
      const checkCurrent = () => {
        if (requireRuntime(sessionId).client.activeNative !== runtime || runtime.status().generation !== generation) {
          throw new Error(t('app.hostSessionUnavailable'));
        }
      };
      return { runtime, checkCurrent };
    },
    [requireRuntime, t],
  );

  const prepareAgentPreferences = useCallback(
    async (sessionId: string) => {
      const { runtime, checkCurrent } = captureRuntime(sessionId);
      const session = findLiveHostSession(getState(), sessionId);
      if (!session) throw new Error(t('app.hostSessionUnavailable'));
      await preferencesStorage.current.load(session.hostId, runtime);
      return { runtime, hostId: session.hostId, checkCurrent };
    },
    [captureRuntime, getState, t],
  );

  const restartAgent = useCallback(
    async (sessionId: string, terminalId: string) => {
      const { runtime, hostId, checkCurrent } = await prepareAgentPreferences(sessionId);
      checkCurrent();
      await runtime.restartAgent(terminalId);
      publishControls();
      await preferencesStorage.current.save(hostId, runtime);
    },
    [prepareAgentPreferences, publishControls],
  );

  const isActivePane = useCallback((sessionId: string, pane: PaneInfo) => {
    const rail = findLiveHostSession(getState(), sessionId)?.terminalRail;
    return rail?.activeTerminalId === pane.terminal_id &&
      rail?.terminals.some(entry => entry.terminalId === pane.terminal_id && entry.paneId === pane.pane_id);
  }, [getState]);

  const openCreatedPane = useCallback(
    async (sessionId: string, pane: PaneInfo, checkCurrent: () => void) => {
      const ready = () => {
        const session = findLiveHostSession(getState(), sessionId);
        const host = session?.hostState;
        const route = session?.terminalRoutes?.[pane.pane_id];
        return session?.connectionStatus === 'ready' && host?.freshness === 'fresh' &&
          host.syncStatus === 'synced' && !host.needsResync &&
          (!session.terminalRoutes || (route?.eligible && route.selected)) &&
          host.snapshot?.panes.some(item =>
            item.pane_id === pane.pane_id && item.terminal_id === pane.terminal_id) ? session : undefined;
      };
      checkCurrent();
      // Creation can finish before the event stream replaces the initial shell.
      // Refresh the projection once without replaying the creation or agent start.
      let session = ready();
      if (!session) {
        const live = requireRuntime(sessionId);
        const refreshed = await live.client.refreshHostState();
        checkCurrent();
        live.acceptHostState(refreshed);
        session = ready();
        if (!session) throw new Error(t('app.hostSessionUnavailable'));
      }
      const route = session.terminalRoutes?.[pane.pane_id];
      if (route) {
        if (!appCore.claimTerminalRoute(sessionId, pane.pane_id, route.ticket)) {
          throw new Error(t('app.hostSessionUnavailable'));
        }
        publishControls();
      } else {
        terminals.openPane(sessionId, pane);
      }
      if (!isActivePane(sessionId, pane)) throw new Error(t('app.hostSessionUnavailable'));
      navigation.selectPane(null);
      select(sessionId);
    },
    [appCore, getState, isActivePane, navigation, publishControls, requireRuntime, select, t, terminals],
  );

  const launchTab = useCallback(
    async (sessionId: string, launch: (runtime: HostRuntimeConnection) => Promise<RuntimeTabCreationResult>) => {
      const { runtime, hostId, checkCurrent } = await prepareAgentPreferences(sessionId);
      const open = (created: RuntimeTabCreationResult) => openCreatedPane(sessionId, created.root_pane, checkCurrent);
      checkCurrent();
      let created: RuntimeTabCreationResult;
      try {
        created = await launch(runtime);
      } catch (error) {
        // A failed agent start can still leave a usable shell. Never retry creation.
        const partial = (error as { created?: RuntimeTabCreationResult } | null)?.created;
        if (partial) await open(partial);
        throw error;
      }
      await open(created);
      await preferencesStorage.current.save(hostId, runtime);
    },
    [openCreatedPane, prepareAgentPreferences],
  );

  const copyAgent = useCallback(
    (sessionId: string, terminalId: string, label?: string) =>
      launchTab(sessionId, runtime => runtime.copyAgent(terminalId, label)),
    [launchTab],
  );

  const addPane = useCallback(
    (sessionId: string, workspaceId: string, choice: LauncherChoice) =>
      launchTab(sessionId, runtime => runtime.createTabWithLaunch(
        workspaceId, '', choice === 'shell' ? { type: 'shell' } : { type: 'agent', kind: choice },
      )),
    [launchTab],
  );

  const renameSpace = useCallback(
    async (sessionId: string, workspaceId: string, label: string) => {
      await requireRuntime(sessionId).client.native.renameWorkspace(workspaceId, label.trim());
      publishControls();
    },
    [publishControls, requireRuntime],
  );

  const claimPane = useCallback((source: string, requested: PaneInfo, expectedLogicalId?: string | null) => {
    const view = getState();
    let pane = requested;
    if (expectedLogicalId !== undefined) {
      const session = findLiveHostSession(view, source);
      const current = session?.terminalRoutes?.[requested.pane_id]?.logicalId;
      const matching = session && sessionSnapshot(session).panes.find(
        item => item.pane_id === requested.pane_id && item.terminal_id === requested.terminal_id,
      );
      if (!matching || (current ?? null) !== expectedLogicalId) return;
      pane = matching;
    }
    const admitted = admitPane(view, source, pane,
      (sessionId, paneId, ticket) => appCore.claimTerminalRoute(sessionId, paneId, ticket),
      terminals.prepareHandoff);
    if (!admitted) return;
    // A ticketed claim selects the terminal atomically. Only legacy panes
    // still need to be opened by pane ID.
    if (findLiveHostSession(view, source)?.terminalRoutes) {
      publishControls();
      if (!isActivePane(admitted.sessionId, admitted.pane)) return;
    } else {
      terminals.openPane(admitted.sessionId, admitted.pane);
    }
    return admitted;
  }, [appCore, getState, isActivePane, publishControls, terminals]);

  const activatePaneTerminal = useCallback(
    (sessionId: string, pane: PaneInfo) => {
      const admitted = claimPane(sessionId, pane);
      if (admitted && admitted.sessionId !== sessionId) select(admitted.sessionId);
    },
    [claimPane, select],
  );

  const openPaneTerminal = useCallback(
    (source: string, requested: PaneInfo, focusAgent = false, expectedLogicalId?: string | null) => {
      const admitted = claimPane(source, requested, expectedLogicalId);
      if (!admitted) return false;
      const { sessionId, pane } = admitted;
      navigation.selectPane(null);
      select(sessionId);
      if (findLiveHostSession(getState(), sessionId)?.connectionStatus !== 'ready') return true;
      const runtime = runtimesRef.current.get(sessionId);
      const focus = focusAgent
        ? runtime?.client.native.requestHerdrApi({
            method: 'agent.focus',
            params: { target: pane.pane_id },
          })
        : runtime?.client.native.requestHerdrApi({
            method: 'pane.focus',
            params: { pane_id: pane.pane_id },
          });
      focus?.catch(error => scheduleReconnect(sessionId, error));
      return true;
    },
    [claimPane, getState, navigation, runtimesRef, scheduleReconnect, select],
  );

  const openAgentTerminal = useCallback(
    (sessionId: string, agent: AgentInfo, logicalTerminalId?: string) => {
      openPaneTerminal(sessionId, agent, !!agent.agent, logicalTerminalId ?? null);
    },
    [openPaneTerminal],
  );

  const openSshShell = useCallback(
    (sessionId: string, title?: string) => {
      navigation.selectPane(null);
      terminals.openSshShell(sessionId, title?.trim() || t('terminal.sshShell'));
      select(sessionId);
    },
    [navigation, select, t, terminals],
  );

  const closeTerminal = useCallback(
    (sessionId: string, terminalId: string) => {
      closeSessionTerminal(runtimesRef.current.get(sessionId), terminals, sessionId, terminalId);
    },
    [runtimesRef, terminals],
  );

  const createWorkspace = useCallback(
    async (sessionId: string, cwd: string, choice: LauncherChoice) => {
      const { runtime, checkCurrent } = captureRuntime(sessionId);
      const pane = await launchFolder(runtime, cwd, choice);
      await openCreatedPane(sessionId, pane, checkCurrent);
    },
    [captureRuntime, openCreatedPane],
  );

  const closeSpace = useCallback(
    async (sessionId: string, workspaceId: string) => {
      await requireRuntime(sessionId).client.native.closeWorkspace(workspaceId);
      publishControls();
    },
    [publishControls, requireRuntime],
  );

  const closeTab = useCallback(
    async (sessionId: string, tabId: string) => {
      await requireRuntime(sessionId).client.native.closeTab(tabId);
    },
    [requireRuntime],
  );

  const startServer = useCallback(
    async (sessionId: string) => {
      const runtime = runtimesRef.current.get(sessionId);
      if (!runtime) return;
      try {
        await runtime.client.native.startHerdrServer();
      } catch (error) {
        scheduleReconnect(sessionId, error);
      }
    },
    [runtimesRef, scheduleReconnect],
  );

  const terminalTargets: TerminalRenderTarget[] = useMemo(
    () =>
      state.sessions.flatMap(session => {
        const runtime = runtimesRef.current.get(session.id);
        if (!runtime?.client.activeNative) return [];
        const snapshot = sessionSnapshot(session);
        const sessionTerminals = terminals.get(session.id, state).sessions;
        return sessionTerminals.flatMap(terminal => {
          const route = session.terminalRoutes?.[terminal.paneId];
          if (route && !route.selected && !route.attached) return [];
          const pane = snapshot.panes.find(item => item.terminal_id === terminal.terminalId);
          const tab = snapshot.tabs.find(item => item.tab_id === pane?.tab_id);
          return [{
            key: terminalRendererKey(session.id, terminal.terminalId),
            route,
            hostSessionId: session.id,
            client: runtime.client,
            session: terminal,
            prewarm: session.connectionStatus === 'ready' && pane !== undefined
              && pane.workspace_id === session.selection.workspaceId,
            agentStatus: tab?.agent_status ?? pane?.agent_status,
            scroll: pane?.scroll ?? undefined,
          }];
        });
      }),
    [runtimesRef, state, terminals],
  );

  return useMemo(
    () => ({
      terminalTargets,
      activatePaneTerminal,
      openPaneTerminal,
      openAgentTerminal,
      openSshShell,
      closeTerminal,
      createWorkspace,
      addPane,
      renameSpace,
      closeSpace,
      closeTab,
      restartAgent,
      copyAgent,
      startServer,
    }),
    [
      activatePaneTerminal,
      closeSpace,
      closeTab,
      closeTerminal,
      createWorkspace,
      addPane,
      renameSpace,
      restartAgent,
      copyAgent,
      openAgentTerminal,
      openPaneTerminal,
      openSshShell,
      startServer,
      terminalTargets,
    ],
  );
}
