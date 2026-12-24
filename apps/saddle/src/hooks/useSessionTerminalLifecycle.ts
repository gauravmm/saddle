import type { LauncherChoice } from '../services/sessionLauncher';
import { bestEffortCleanup } from '../services/backgroundOperations';
import { browserRegistry } from '../browser/registry';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { HostRuntimeConnection, RuntimeTabCreationResult } from 'react-native-saddle-ssh';
import type { TFunction } from 'i18next';

import type { AppNavigationController } from './useAppNavigation';
import type { useTerminalSessions } from './useTerminalSessions';
import type { SessionRuntimeStore } from './sessionRuntimeTypes';
import { findLiveHostSession, sessionSnapshot } from '../liveHostSessions';
import { launchFolder } from '../lib/herdrCreationFlows';
import {
  terminalRendererKey,
  type TerminalRenderTarget,
} from '../lib/terminalRenderer';
import type { AgentInfo, PaneInfo } from '../types';
import { AgentPreferencesStorage } from '../services/agentPreferences';
import { reportBackgroundFailure } from '../services/backgroundOperations';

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

  const prepareAgentPreferences = useCallback(
    async (sessionId: string) => {
      const runtime = requireRuntime(sessionId).client.native;
      const generation = runtime.status().generation;
      const checkCurrent = () => {
        if (requireRuntime(sessionId).client.activeNative !== runtime || runtime.status().generation !== generation) {
          throw new Error(t('app.hostSessionUnavailable'));
        }
      };
      const session = findLiveHostSession(getState(), sessionId);
      if (!session) throw new Error(t('app.hostSessionUnavailable'));
      await preferencesStorage.current.load(session.hostId, runtime);
      return { runtime, hostId: session.hostId, checkCurrent };
    },
    [requireRuntime, getState, t],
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

  const launchTab = useCallback(
    async (sessionId: string, launch: (runtime: HostRuntimeConnection) => Promise<RuntimeTabCreationResult>) => {
      const { runtime, hostId, checkCurrent } = await prepareAgentPreferences(sessionId);
      const open = (created: RuntimeTabCreationResult) => {
        checkCurrent();
        navigation.selectPane(null);
        terminals.openPane(sessionId, created.root_pane);
        select(sessionId);
        publishControls();
      };
      checkCurrent();
      let created: RuntimeTabCreationResult;
      try {
        created = await launch(runtime);
      } catch (error) {
        // A failed agent start can still leave a usable shell. Never retry creation.
        const partial = (error as { created?: RuntimeTabCreationResult } | null)?.created;
        if (partial) open(partial);
        throw error;
      }
      open(created);
      await preferencesStorage.current.save(hostId, runtime);
    },
    [navigation, prepareAgentPreferences, publishControls, select, terminals],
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

  const activatePaneTerminal = useCallback(
    (sessionId: string, pane: PaneInfo) => terminals.openPane(sessionId, pane),
    [terminals],
  );

  const openPaneTerminal = useCallback(
    (sessionId: string, pane: PaneInfo, focusAgent = false) => {
      navigation.selectPane(null);
      terminals.openPane(sessionId, pane);
      select(sessionId);
      if (
        findLiveHostSession(getState(), sessionId)?.connectionStatus !== 'ready'
      )
        return;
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
    },
    [getState, navigation, runtimesRef, scheduleReconnect, select, terminals],
  );

  const openAgentTerminal = useCallback(
    (sessionId: string, agent: AgentInfo) => {
      const session = findLiveHostSession(getState(), sessionId);
      const pane =
        session &&
        sessionSnapshot(session).panes.find(
          item => item.pane_id === agent.pane_id,
        );
      if (pane) openPaneTerminal(sessionId, pane, !!agent.agent);
    },
    [openPaneTerminal, getState],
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
      const client = runtimesRef.current.get(sessionId)?.client;
      bestEffortCleanup(browserRegistry.closeTerminal(sessionId, terminalId));
      client?.terminal.closeTerminalBridge(terminalId);
      terminals.close(sessionId, terminalId);
    },
    [runtimesRef, terminals],
  );

  const createWorkspace = useCallback(
    async (sessionId: string, cwd: string, choice: LauncherChoice) => {
      const runtime = requireRuntime(sessionId).client.native;
      const pane = await launchFolder(runtime, cwd, choice);
      if (requireRuntime(sessionId).client.activeNative !== runtime) throw new Error(t('app.hostSessionUnavailable'));
      navigation.selectPane(null);
      terminals.openPane(sessionId, pane);
      select(sessionId);
    },
    [navigation, requireRuntime, select, terminals, t],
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
        return sessionTerminals.map(terminal => {
          const pane = snapshot.panes.find(item => item.terminal_id === terminal.terminalId);
          const tab = snapshot.tabs.find(item => item.tab_id === pane?.tab_id);
          return {
            key: terminalRendererKey(session.id, terminal.terminalId),
            hostSessionId: session.id,
            client: runtime.client,
            session: terminal,
            prewarm: session.connectionStatus === 'ready' && pane !== undefined
              && pane.workspace_id === session.selection.workspaceId,
            agentStatus: tab?.agent_status ?? pane?.agent_status,
            scroll: pane?.scroll ?? undefined,
          };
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
