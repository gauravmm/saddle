import { useMemo, useRef } from 'react';
import { BlurTargetView } from 'expo-blur';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type ViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import { useSpacesSidebar } from '../hooks/useSpacesSidebar';
import { paneDisplayStatus } from '../lib/paneStatus';
import type { DevicePreferencesController } from '../hooks/useDevicePreferences';
import type { HostManagementController } from '../hooks/useHostManagement';
import type { AppNavigationController } from '../hooks/useAppNavigation';
import type { RemoteFilesController } from '../hooks/useRemoteFilesController';
import type { SessionRuntimeController } from '../hooks/useSessionRuntimeManager';
import type { useApplicationSecurity } from '../hooks/useApplicationSecurity';
import type { useLiveHostTelemetry } from '../hooks/useLiveHostTelemetry';
import type { useTerminalHistory } from '../hooks/useTerminalHistory';
import type { useTerminalSessions } from '../hooks/useTerminalSessions';
import { paneRows, type HerdHostQueue, type HerdQueueAgent } from '../herdQueue';
import { shouldEnableAppGlass } from '../lib/appGlass';
import { hostDisplayName } from '../lib/hostProfiles';
import type { TerminalReopen } from '../lib/terminalRenderer';
import { terminalRoute } from '../lib/terminalAdmission';
import { isLiveHostSshConnected, visibleLiveHostLatency } from '../lib/liveHostLatency';
import { dismissAgentAlertsForTab, alertAgent, testNotificationPresented } from '../services/alerts';
import {
  ignoreExpectedCancellation,
  reportBackgroundFailure,
} from '../services/backgroundOperations';
import { startBackgroundMonitoring, stopBackgroundMonitoring } from '../services/backgroundMonitoring';
import { useTheme } from '../theme';
import { AgentStatusAnimationProvider } from './app-ui';
import { AppBackground } from './AppBackground';
import { AppOverlays } from './AppOverlays';
import { BrowserSurface } from '../browser/BrowserSurface';
import { browserRegistry, connectedBrowserRuntimes } from '../browser/registry';
import {
  StableStatusBar,
  TerminalKeepAwake,
  TerminalVolumeKeyBinding,
} from './AppPlatformBindings';
import { ConnectRequiredScreen } from './ConnectRequiredScreen';
import { GlassProvider } from './GlassSurface';
import { HerdScreen, LiveSessionView, MoreScreen } from './deferredScreens';
import { ScreenUpdates, WarmScreenReveal } from './ScreenUpdates';
import { Text } from './ui/text';

interface AppShellProps {
  notificationsAllowed?: boolean;
  preferences: DevicePreferencesController;
  hosts: HostManagementController;
  sessions: SessionRuntimeController;
  navigation: AppNavigationController;
  remoteFiles: RemoteFilesController;
  security: ReturnType<typeof useApplicationSecurity>;
  terminals: ReturnType<typeof useTerminalSessions>;
  telemetry: ReturnType<typeof useLiveHostTelemetry>;
  history: ReturnType<typeof useTerminalHistory>;
}

/** Main application presentation. State and lifecycle stay in domain controllers. */
export function AppShell({
  notificationsAllowed,
  preferences,
  hosts,
  sessions,
  navigation,
  remoteFiles,
  security,
  terminals,
  telemetry,
  history,
}: AppShellProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const navigationBlurTargetRef = useRef<ViewInstance | null>(null);
  const storedPreferences = preferences.value;
  const effectivePreferences = storedPreferences;
  const {
    alertsEnabled,
    agentAlertLevel,
    persistentAlertDurationSeconds,
    biometricForKeys,
    appearance,
    fullscreenApp,
    appBackgroundImageUri,
    appBackgroundDimming,
    appGlassEnabled,
    developerOptionsEnabled,
    language,
    keepScreenOn,
    reopenTerminalOnLaunch,
    agentCommand,
    terminal: terminalPreferences,
    terminalControlUsage,
  } = effectivePreferences;
  const canStartMonitoring = alertsEnabled && notificationsAllowed === true &&
    sessions.restoreComplete && sessions.presentationSessions.length > 0;
  const activeSession = sessions.activeSession;
  const { getClient, herdView, state: sessionState, presentationSessions } = sessions;
  const viewportSession = activeSession;
  const viewportSessionId = viewportSession?.id;
  const viewportTerminalState = useMemo(
    () => viewportSessionId ? terminals.get(viewportSessionId, sessionState) : null,
    [sessionState, terminals, viewportSessionId],
  );
  const selectedPane = viewportTerminalState?.sessions.find(
    terminal => terminal.terminalId === viewportTerminalState.activeTerminalId,
  )?.paneId;
  const activeRoute = selectedPane ? viewportSession?.terminalRoutes?.[selectedPane] : undefined;
  let reopen: TerminalReopen | undefined;
  if (selectedPane && activeRoute?.attached && !activeRoute.eligible) {
    // Only offer the replacement selected by Core for this exact terminal lifetime.
    const replacement = terminalRoute(sessionState, activeRoute.logicalId, selectedPane);
    const session = presentationSessions.find(item => item.id === replacement?.session.id);
    const pane = session?.snapshot.panes.find(item => item.pane_id === replacement?.paneId);
    if (replacement && session && pane) {
      reopen = {
        via: replacement.evidence.forwarded ? hostDisplayName(session.host) : undefined,
        open: () => {
          const current = terminalRoute(sessions.getState(), activeRoute.logicalId, selectedPane);
          if (current?.evidence.ticket === replacement.evidence.ticket) sessions.openPaneTerminal(session.id, pane);
        },
      };
    }
  }
  const liveClient = sessions.activeClient?.activeNative
    ? sessions.activeClient
    : null;
  const activeTelemetry = activeSession
    ? telemetry.get(activeSession.id)
    : null;
  const terminalVisible =
    navigation.state.tab === 'terminal' && !hosts.editorProfile;
  const immersiveTerminal = terminalVisible && Boolean(activeSession);
  const activeTerminalVisible = Boolean(
    immersiveTerminal &&
      activeSession &&
      viewportTerminalState?.activeTerminalId,
  );
  const { onLayout, sidebarWidth, sidebarStyle, toggleSidebar } = useSpacesSidebar();
  const split = immersiveTerminal && sidebarWidth > 0;
  const hideNavigation = immersiveTerminal && !split;
  const feedVisible = split || navigation.state.tab === 'hosts' || navigation.state.tab === 'herd';
  const fullscreenVisible = immersiveTerminal
    ? activeTerminalVisible && terminalPreferences.fullscreen
    : fullscreenApp;

  const openGlobalKeychain = () => {
    ignoreExpectedCancellation(hosts.openGlobalKeychain());
  };

  const openAgentFiles = (sessionId: string, paneId: string) => {
    const pane = sessions.presentationSessions
      .find(session => session.id === sessionId)
      ?.snapshot.panes.find(item => item.pane_id === paneId);
    if (pane) remoteFiles.open(sessionId, pane.terminal_id);
  };

  const getHerdPresentation = useMemo(() => {
    const prepare = () => {
      const herdProjection = herdView(
        presentationSessions.map(session => ({
          sessionId: session.id,
          hostLabel: hostDisplayName(session.host),
          address: session.host.host,
        })),
      );
      const terminalStatuses = new Map(presentationSessions.map(session =>
        [session.id, new Map(terminals.get(session.id, sessionState).sessions.map(terminal =>
          [terminal.terminalId, terminal.status] as const,
        ))] as const,
      ));
      const herdQueues: HerdHostQueue[] = herdProjection.hosts.map(host => {
        const session = presentationSessions.find(item => item.id === host.id);
        const status = session?.connectionStatus;
        const state = session?.hostState;
        return {
          ...host,
          profileId: session?.host.id,
          herdrEnabled: session?.host.herdrEnabled !== false,
          pending: status === 'connecting' || status === 'reconnecting' ? status : undefined,
          lastActivityMs: Math.max(state?.lastEventAtMs ?? 0, state?.lastSyncedAtMs ?? 0),
        };
      });
      const queuesById = new Map(herdQueues.map(queue => [queue.id, queue]));
      const rows = herdQueues.flatMap(host => {
        const session = presentationSessions.find(item => item.id === host.id);
        const hostAgents = herdProjection.agents.filter(item => item.hostId === host.id);
        const panes = paneRows(host, session?.snapshot.panes ?? [], hostAgents);
        const routes = session?.paneRoutes;
        if (!routes) return panes;
        return panes.flatMap<HerdQueueAgent>(item => {
          const route = routes[item.agent.pane_id];
          if (!route) return [item];
          const owner = queuesById.get(route.ownerSessionId);
          if (!route.selected || !owner) return [];
          if (owner.id === host.id) return [item];
          return [{
            ...item, hostLabel: owner.label,
            route: { ownerSessionId: owner.id, ownerPaneId: route.ownerPaneId, viaLabel: host.label },
          }];
        });
      });
      const routesByHost = new Map(presentationSessions.map(session => [session.id, session.terminalRoutes]));
      const agents = rows.map(item => ({
        ...item,
        logicalTerminalId: routesByHost.get(item.hostId)?.[item.agent.pane_id]?.logicalId,
        terminalStatus: terminalStatuses.get(item.hostId)?.get(item.agent.terminal_id),
      }));
      return { herdQueues, agents };
    };
    // A hidden screen does not need a native projection until it is revealed.
    let prepared: ReturnType<typeof prepare> | undefined;
    return () => {
      prepared ??= prepare();
      return prepared;
    };
  }, [herdView, presentationSessions, sessionState, terminals]);

  const renderHerd = () => {
    const { herdQueues, agents } = getHerdPresentation();
    const route = selectedPane ? viewportSession?.paneRoutes?.[selectedPane] : undefined;
    return (
      <HerdScreen
        sidebarWidth={split ? sidebarWidth : undefined}
        selectedHostId={split ? route?.ownerSessionId ?? viewportSessionId : undefined}
        selectedPaneId={split ? route?.ownerPaneId ?? selectedPane : undefined}
        getClient={getClient}
        getLauncherRemote={id => getClient(id)?.activeNative ?? undefined}
        queues={herdQueues}
        agents={agents}
        savedHosts={hosts.hosts}
        connectingHostIds={sessions.connectingHostIds}
        telemetry={telemetry.state}
        agentCommand={agentCommand}
        onConnectSavedHost={host => {
          sessions
            .connectSavedHost(host)
            .catch(error => hosts.setError(String(error)));
        }}
        onEditHost={hosts.openEditor}
        onOpenBrowser={() => browserRegistry.openLocal()}
        onOpenSettings={() => navigation.selectTab('more')}
        onCreateWorkspace={sessions.createWorkspace}
        onAddPane={sessions.addPane}
        onRenameSpace={sessions.renameSpace}
        onCloseSpace={sessions.closeSpace}
        onCloseTab={sessions.closeTab}
        onRestartAgent={sessions.restartAgent}
        onCopyAgent={sessions.copyAgent}
        onRefresh={async () => {
          await Promise.all(presentationSessions.map(async session => {
            if (session.connectionStatus === 'disconnected' || session.connectionStatus === 'error') {
              return sessions.connectSavedHost(session.host);
            }
            if (isLiveHostSshConnected(session.connectionStatus)) {
              return sessions.refresh(session.id);
            }
          }));
        }}
        onOpenTerminal={sessions.openAgentTerminal}
        onSetAgentPinned={async (hostId, terminalId, pinned) => {
          await sessions.getClient(hostId)?.native.setAgentPinned(terminalId, pinned);
        }}
        onMarkAgentUnread={async (hostId, terminalId) => {
          await sessions.getClient(hostId)?.native.markAgentUnread(terminalId);
        }}
        onOpenFiles={(sessionId, agent) =>
          openAgentFiles(sessionId, agent.pane_id)
        }
        onStartServer={sessions.startServer}
        onCheckHerdr={sessions.checkHerdr}
        onInstallHerdr={sessions.installHerdr}
        onOpenHerdrInstallation={sessions.openHerdrInstallation}
        herdrInstallations={sessions.herdrInstallations}
        onOpenSshShell={sessions.openSshShell}
      />
    );
  };

  const overlaysVisible =
    hosts.editorProfile !== null ||
    hosts.unlockedGlobalKeys !== null ||
    hosts.knownHostsOpen ||
    navigation.licensesOpen;

  return (
    <>
      <StableStatusBar
        hidden={fullscreenVisible}
        isDark={isDark}
      />
      <SafeAreaView
        className="flex-1 bg-background"
        // Android's display-cutout inset remains even with the status bar hidden.
        edges={fullscreenVisible && Platform.OS !== 'ios' ? ['left', 'right'] : ['top', 'left', 'right']}
      >
        <TerminalVolumeKeyBinding
          enabled={activeTerminalVisible}
          volumeUpAction={terminalPreferences.volumeUpAction}
          volumeDownAction={terminalPreferences.volumeDownAction}
        />
        {keepScreenOn && activeTerminalVisible ? <TerminalKeepAwake /> : null}
        <GlassProvider
          blurTarget={navigationBlurTargetRef}
          enabled={shouldEnableAppGlass(appGlassEnabled, appBackgroundImageUri)}
        >
          <View className="flex-1 bg-background" onLayout={onLayout}>
            {/* Android only captures this target while a surface requests blur. */}
            <BlurTargetView
              ref={navigationBlurTargetRef}
              style={styles.navigationBlurTarget}
            >
              {/* Populated tabs remain mounted to preserve renderer/native-tree latency. */}
              <View
                accessibilityElementsHidden={hideNavigation}
                importantForAccessibility={hideNavigation ? 'no-hide-descendants' : 'auto'}
                pointerEvents={hideNavigation ? 'none' : 'auto'}
                style={hideNavigation ? styles.hiddenTab : split ? sidebarStyle : styles.navigationForeground}
              >
                <AppBackground
                  uri={appBackgroundImageUri}
                  dimming={appBackgroundDimming}
                />

                {navigation.mountedTabs.has('hosts') || navigation.mountedTabs.has('herd') || split ? (
                  <View
                    accessibilityElementsHidden={!feedVisible}
                    importantForAccessibility={feedVisible ? 'auto' : 'no-hide-descendants'}
                    pointerEvents={feedVisible ? 'auto' : 'none'}
                    style={feedVisible ? styles.tabScreen : styles.hiddenTab}
                  >
                    <WarmScreenReveal active={feedVisible}
                      contentKey={(feedVisible || immersiveTerminal) && !overlaysVisible ? 'herd' : null}>
                      {deferRefresh => (
                        <AgentStatusAnimationProvider enabled={feedVisible && !overlaysVisible && !deferRefresh}>
                          <ScreenUpdates active={feedVisible} holdContent={deferRefresh}>
                            {renderHerd}
                          </ScreenUpdates>
                        </AgentStatusAnimationProvider>
                      )}
                    </WarmScreenReveal>
                  </View>
                ) : null}

                {navigation.mountedTabs.has('terminal') &&
                  !activeSession &&
                  !navigation.notificationDestination &&
                  navigation.state.tab === 'terminal' && (
                    <ConnectRequiredScreen
                      destination={t('nav.terminal')}
                      onPickHost={() => navigation.selectTab('hosts')}
                    />
                  )}

                {navigation.mountedTabs.has('more') ? (
                  <View
                    importantForAccessibility={
                      navigation.state.tab === 'more'
                        ? 'auto'
                        : 'no-hide-descendants'
                    }
                    pointerEvents={
                      navigation.state.tab === 'more' ? 'auto' : 'none'
                    }
                    style={
                      navigation.state.tab === 'more'
                        ? styles.tabScreen
                        : styles.hiddenTab
                    }
                  >
                    <ScreenUpdates active={navigation.state.tab === 'more'}>
                      {() => (
                        <MoreScreen
                          onNewHost={() => {
                            navigation.selectTab('herd');
                            hosts.openNewHost();
                          }}
                          onBack={() => navigation.selectTab('herd')}
                          notificationsAllowed={notificationsAllowed}
                          alertsEnabled={alertsEnabled}
                          agentAlertLevel={agentAlertLevel}
                          backgroundMonitoringAvailable={canStartMonitoring}
                          persistentAlertDurationSeconds={
                            persistentAlertDurationSeconds
                          }
                          biometricForKeys={biometricForKeys}
                          globalKeyCount={hosts.globalSshKeys.length}
                          savedHosts={hosts.hosts}
                          onEditHost={hosts.openEditor}
                          knownHosts={
                            hosts.knownHostsState.status === 'loaded'
                              ? hosts.knownHosts
                              : null
                          }
                          appearance={appearance}
                          appFontSizePercent={storedPreferences.appFontSizePercent}
                          fullscreenApp={fullscreenApp}
                          appBackgroundImageUri={
                            storedPreferences.appBackgroundImageUri
                          }
                          appBackgroundDimming={
                            storedPreferences.appBackgroundDimming
                          }
                          appGlassEnabled={storedPreferences.appGlassEnabled}
                          developerOptionsEnabled={developerOptionsEnabled}
                          language={language}
                          keepScreenOn={keepScreenOn}
                          reopenTerminalOnLaunch={reopenTerminalOnLaunch}
                          agentCommand={agentCommand}
                          terminalHistory={history.entries}
                          terminalPreferences={storedPreferences.terminal}
                          terminalControlUsage={terminalControlUsage}
                          onAlertsChange={value =>
                            preferences.setPreference('alertsEnabled', value)
                          }
                          onAgentAlertLevelChange={value =>
                            preferences.setPreference('agentAlertLevel', value)
                          }
                          onBackgroundMonitoringChange={async enabled => {
                            if (enabled && !canStartMonitoring) return;
                            try {
                              if (enabled) await startBackgroundMonitoring();
                              else await stopBackgroundMonitoring();
                            } catch (error) {
                              hosts.setError(
                                t('app.backgroundUnavailable', {
                                  error: String(error),
                                }),
                              );
                            }
                          }}
                          onPersistentAlertDurationChange={value =>
                            preferences.setPreference(
                              'persistentAlertDurationSeconds',
                              value,
                            )
                          }
                          onTestAgentNotification={async () => {
                            const paneId = `whip-alert-test-${Date.now()}`;
                            await alertAgent(
                              {
                                terminal_id: 'whip-alert-test',
                                agent: 'Whip',
                                agent_status: 'done',
                                workspace_id: 'whip-alert-test',
                                tab_id: 'whip-alert-test',
                                pane_id: paneId,
                                focused: false,
                                revision: 0,
                              },
                              false,
                              {
                                hostId: 'whip-alert-test',
                                paneId,
                              },
                              t('settings.testAgentNotificationTab'),
                              agentAlertLevel,
                              persistentAlertDurationSeconds * 1_000,
                            );
                            return testNotificationPresented(paneId);
                          }}
                          onBiometricForKeysChange={value => {
                            ignoreExpectedCancellation(
                              security.updateBiometricForKeys(value),
                            );
                          }}
                          onManageGlobalKeychain={openGlobalKeychain}
                          onManageKnownHosts={hosts.openKnownHosts}
                          onOpenLicenses={navigation.openLicenses}
                          onAppearanceChange={value =>
                            preferences.setPreference('appearance', value)
                          }
                          onAppFontSizePercentChange={value =>
                            preferences.setPreference('appFontSizePercent', value)
                          }
                          onFullscreenAppChange={value =>
                            preferences.setPreference('fullscreenApp', value)
                          }
                          onAppBackgroundImageChange={value =>
                            preferences.setPreference(
                              'appBackgroundImageUri',
                              value,
                            )
                          }
                          onAppBackgroundDimmingChange={value =>
                            preferences.setPreference(
                              'appBackgroundDimming',
                              value,
                            )
                          }
                          onAppGlassEnabledChange={value =>
                            preferences.setPreference('appGlassEnabled', value)
                          }
                          onDeveloperOptionsEnabledChange={value => {
                            preferences.setPreference(
                              'developerOptionsEnabled',
                              value,
                            );
                            if (!value) {
                              preferences.setTerminalPreferences(current =>
                                current.visualHints
                                  ? { ...current, visualHints: false }
                                  : current,
                              );
                            }
                          }}
                          onLanguageChange={value =>
                            preferences.setPreference('language', value)
                          }
                          onKeepScreenOnChange={value =>
                            preferences.setPreference('keepScreenOn', value)
                          }
                          onReopenTerminalOnLaunchChange={value =>
                            preferences.setPreference(
                              'reopenTerminalOnLaunch',
                              value,
                            )
                          }
                          onAgentCommandChange={value =>
                            preferences.setPreference('agentCommand', value)
                          }
                          onDeleteTerminalHistory={history.remove}
                          onToolbarChange={preferences.setTerminalToolbar}
                          onTerminalPreferencesChange={
                            preferences.setTerminalPreferences
                          }
                        />
                      )}
                    </ScreenUpdates>
                  </View>
                ) : null}
              </View>

              {navigation.mountedTabs.has('terminal') &&
                viewportSession && viewportTerminalState && (
                  <AgentStatusAnimationProvider enabled={terminalVisible && !overlaysVisible}>
                    <LiveSessionView
                      sidebar={toggleSidebar ? {
                        width: sidebarWidth,
                        toggle: toggleSidebar,
                        needsAttention: !sidebarWidth && presentationSessions.some(session =>
                          session.connectionStatus === 'ready' &&
                          session.snapshot.panes.some(pane => session.paneRoutes?.[pane.pane_id]?.selected !== false &&
                            paneDisplayStatus(pane) === 'blocked'),
                        ),
                      } : undefined}
                      session={viewportSession}
                      reopen={reopen}
                      client={activeSession ? liveClient : sessions.getClient(viewportSession.id) ?? null}
                      visible={terminalVisible && Boolean(activeSession)}
                      retainCanvas={navigation.state.tab === 'herd' && !!activeSession && !overlaysVisible}
                      attentionVisible={terminalVisible && !overlaysVisible}
                      latencyMs={visibleLiveHostLatency(
                        viewportSession.connectionStatus,
                        activeTelemetry?.latencyMs ?? null,
                      )}
                      latencyWarningActive={
                        viewportSession.connectionStatus === 'ready' &&
                        Boolean(activeTelemetry?.latencyWarning.active)
                      }
                      terminalState={viewportTerminalState}
                      terminalTargets={sessions.terminalTargets}
                      terminalPreferences={terminalPreferences}
                      terminalControlUsage={terminalControlUsage}
                      terminalHistory={history.entries}
                      onOpenFiles={remoteFiles.open}
                      composerDraftRequest={remoteFiles.draftRequest?.hostSessionId === viewportSession.id ? remoteFiles.draftRequest : undefined}
                      onComposerDraftConsumed={remoteFiles.consumeDraft}
                      composerStore={terminals.composerStore}
                      onTerminalControlUse={
                        preferences.recordTerminalControlUse
                      }
                      onTerminalHistoryEntry={history.record}
                      onInteraction={(sessionId, tabId) => {
                        reportBackgroundFailure(
                          dismissAgentAlertsForTab(sessionId, tabId),
                          'tab-alert-dismiss',
                        );
                      }}
                      onExit={navigation.showHerd}
                      onOpenPane={(sessionId, pane) => {
                        sessions.select(sessionId);
                        sessions.activatePaneTerminal(sessionId, pane);
                        navigation.selectPane(pane.pane_id);
                      }}
                      onActivateTerminal={sessions.activatePaneTerminal}
                      onOpenSshShell={sessions.openSshShell}
                      onSelectSshShell={terminals.selectSshShell}
                      onRenameSshShell={terminals.renameSshShell}
                      onCloseTerminal={(sessionId, terminalId) => {
                        if (viewportSession.connectionStatus === 'ready') sessions.closeTerminal(sessionId, terminalId);
                      }}
                      onTerminalStatus={terminals.updateStatus}
                      onXrFontSizeChange={xrFontSize =>
                        preferences.setTerminalPreferences(current => ({ ...current, xrFontSize }))
                      }
                      onTerminalFontSizeChange={terminals.updateFontSize}
                    />
                  </AgentStatusAnimationProvider>
                )}
              {navigation.notificationDestination && (
                <View pointerEvents="box-none" className="absolute inset-x-3 top-3" style={styles.notificationDestination}>
                  <View className="flex-row items-center gap-3 rounded-xl border border-border bg-background px-3 py-2 shadow-lg">
                    {!navigation.notificationDestination.error && <ActivityIndicator size="small" />}
                    <View className="min-w-0 flex-1" accessibilityLiveRegion="polite">
                      <Text numberOfLines={1} className="text-sm font-semibold">
                        {t('terminal.opening', { title: navigation.notificationDestination.paneId })}
                      </Text>
                      {navigation.notificationDestination.error && (
                        <Text className="mt-1 text-xs text-destructive">
                          {navigation.notificationDestination.error}
                        </Text>
                      )}
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      className="min-h-11 items-center justify-center px-2"
                      onPress={() => navigation.showTerminal()}
                    >
                      <Text className="text-sm text-muted-foreground">
                        {t(navigation.notificationDestination.error ? 'common.close' : 'common.cancel')}
                      </Text>
                    </Pressable>
                  </View>
                </View>
              )}
            </BlurTargetView>

            <BrowserSurface
              terminalRailVisible={activeTerminalVisible}
              runtimes={connectedBrowserRuntimes(
                sessions.presentationSessions,
                id => sessions.getClient(id)?.native,
              )}
            />
            <AppOverlays
              effectivePreferences={effectivePreferences}
              hosts={hosts}
              sessions={sessions}
              navigation={navigation}
              remoteFiles={remoteFiles}
              security={security}
            />
          </View>
        </GlassProvider>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  navigationBlurTarget: { flex: 1, flexDirection: 'row' },
  notificationDestination: { zIndex: 2 },
  tabScreen: { flex: 1 },
  navigationForeground: { flex: 1, zIndex: 1 },
  hiddenTab: { position: 'absolute', inset: 0, opacity: 0 },
});
