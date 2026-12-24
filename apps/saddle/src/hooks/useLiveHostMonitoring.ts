import { useEffect, useEffectEvent, useMemo } from 'react';
import { AppState } from 'react-native';
import type { AppSessionProjection } from 'react-native-saddle-ssh';
import { isLiveHostSshConnected } from '../lib/liveHostLatency';
import { paneDisplayStatus } from '../lib/paneStatus';

import { flushLatencyDiagnosticWrites } from '../services/latencyDiagnostics';
import { reportBackgroundFailure } from '../services/backgroundOperations';
import { recordNetworkDiagnostic } from '../services/networkDiagnostics';
import {
  startBackgroundMonitoring,
  stopBackgroundMonitoring,
  updateMonitoringCounts,
} from '../services/backgroundMonitoring';

interface LiveHostMonitoringOptions {
  sessions: readonly AppSessionProjection[];
  alertsEnabled: boolean;
  restoreComplete: boolean;
  hostsVisible: boolean;
  setRuntimeMonitoringState: (appActive: boolean, hostsVisible: boolean) => void;
  onBackgroundMonitoringError: (error: unknown) => void;
}

function monitoringCounts(sessions: readonly AppSessionProjection[]) {
  let connected = 0;
  const waiting = new Set<string>();
  for (const session of sessions) {
    if (!isLiveHostSshConnected(session.connectionStatus)) continue;
    connected++;
    // A terminal can be displayed in multiple panes. Ignore stale snapshots.
    if (session.hostState?.freshness !== 'fresh') continue;
    for (const agent of session.hostState.snapshot?.agents ?? []) {
      const route = session.terminalRoutes?.[agent.pane_id];
      if (session.paneRoutes?.[agent.pane_id]?.selected === false || (session.terminalRoutes && !route?.eligible)) continue;
      if (paneDisplayStatus(agent) === 'blocked') {
        waiting.add(route?.logicalId || JSON.stringify([session.id, agent.terminal_id]));
      }
    }
  }
  return { connected, blocked: waiting.size };
}

/** UI visibility only. Android service lifecycle supplies background health policy directly. */
export function useLiveHostMonitoring({
  sessions,
  alertsEnabled,
  restoreComplete,
  hostsVisible,
  setRuntimeMonitoringState,
  onBackgroundMonitoringError,
}: LiveHostMonitoringOptions): void {
  const updateRuntimeMonitoring = useEffectEvent(setRuntimeMonitoringState);
  const reportBackgroundError = useEffectEvent(onBackgroundMonitoringError);

  const liveHostCount = sessions.length;
  const enabled = alertsEnabled && liveHostCount > 0;
  const { connected, blocked } = useMemo(() => monitoringCounts(sessions), [sessions]);

  useEffect(() => {
    if (!restoreComplete || !enabled) return;
    updateMonitoringCounts(connected, liveHostCount - connected, blocked).catch(reportBackgroundError);
  }, [blocked, connected, enabled, liveHostCount, restoreComplete]);

  // Changes to the notification contents must not resume a dismissed service.
  useEffect(() => {
    if (!restoreComplete) return;
    const operation = enabled ? startBackgroundMonitoring() : stopBackgroundMonitoring();
    operation.catch(reportBackgroundError);
  }, [enabled, restoreComplete]);

  useEffect(() => {
    if (liveHostCount === 0) return;
    let previousState = AppState.currentState;
    const subscription = AppState.addEventListener('change', state => {
      recordNetworkDiagnostic('info', 'app-state-changed', {
        from: previousState,
        to: state,
        liveHostCount,
      });
      previousState = state;
      if (state === 'active') {
        updateRuntimeMonitoring(true, hostsVisible);
      } else {
        updateRuntimeMonitoring(false, hostsVisible);
        reportBackgroundFailure(
          flushLatencyDiagnosticWrites(),
          'latency-diagnostics-flush',
        );
      }
    });
    updateRuntimeMonitoring(AppState.currentState === 'active', hostsVisible);
    return () => {
      subscription.remove();
      // Detaching the UI stops visible latency polling. It does not change
      // native background health policy or disconnect process-owned runtimes.
      updateRuntimeMonitoring(false, false);
    };
  }, [hostsVisible, liveHostCount]);
}
