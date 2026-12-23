import { useCallback, useMemo, useRef, useState } from 'react';

import {
  initialLatencyWarningState,
  nextLatencyWarningState,
  type LatencyWarningState,
} from '../lib/latencyWarning';

export const LATENCY_HISTORY_WINDOW_MS = 5 * 60 * 1000;
export const LATENCY_OUTAGE_GAP_MS = 30 * 1000;
const MAX_LATENCY_HISTORY_SAMPLES = 120;
const MIN_IDENTICAL_SAMPLE_INTERVAL_MS = 1000;

export interface LatencySample {
  timestampMs: number;
  latencyMs: number | null;
}

export interface LiveHostTelemetry {
  /** Retained even after retries have aged the last success out of the graph. */
  lastSuccessMs?: number;
  latencyMs: number | null;
  latencyHistory: readonly LatencySample[];
  latencyWarning: LatencyWarningState;
}

const emptyTelemetry: LiveHostTelemetry = {
  latencyMs: null,
  latencyHistory: [],
  latencyWarning: initialLatencyWarningState,
};

export type LiveHostTelemetryState = ReadonlyMap<string, LiveHostTelemetry>;

function appendLatencySample(
  history: readonly LatencySample[],
  sample: LatencySample,
): readonly LatencySample[] {
  const cutoffMs = sample.timestampMs - LATENCY_HISTORY_WINDOW_MS;
  const pruned = history.filter(
    entry => entry.timestampMs >= cutoffMs && entry.timestampMs <= sample.timestampMs,
  );
  const appended = [...pruned, sample];
  return appended.length > MAX_LATENCY_HISTORY_SAMPLES
    ? appended.slice(appended.length - MAX_LATENCY_HISTORY_SAMPLES)
    : appended;
}

export function recordLiveHostLatency(
  state: LiveHostTelemetryState,
  sessionId: string,
  latencyMs: number,
  timestampMs: number = Date.now(),
): LiveHostTelemetryState {
  if (!Number.isFinite(latencyMs) || latencyMs <= 0) return state;
  const current = state.get(sessionId) ?? emptyTelemetry;
  const latencyWarning = nextLatencyWarningState(
    current.latencyWarning,
    latencyMs,
  );
  const lastSample = current.latencyHistory[current.latencyHistory.length - 1];
  if (
    lastSample &&
    current.latencyMs === latencyMs &&
    current.latencyWarning === latencyWarning &&
    timestampMs - lastSample.timestampMs < MIN_IDENTICAL_SAMPLE_INTERVAL_MS
  ) {
    return state;
  }
  const latencyHistory = appendLatencySample(current.latencyHistory, {
    timestampMs,
    latencyMs,
  });
  const next = new Map(state);
  next.set(sessionId, { lastSuccessMs: timestampMs, latencyMs, latencyHistory, latencyWarning });
  return next;
}

export function recordLiveHostLatencyOutage(
  state: LiveHostTelemetryState,
  sessionId: string,
  timestampMs: number = Date.now(),
): LiveHostTelemetryState {
  const current = state.get(sessionId) ?? emptyTelemetry;
  const lastSample = current.latencyHistory[current.latencyHistory.length - 1];
  if (
    lastSample?.latencyMs === null &&
    current.latencyMs === null &&
    timestampMs - lastSample.timestampMs < MIN_IDENTICAL_SAMPLE_INTERVAL_MS
  ) {
    return state;
  }
  const latencyHistory = appendLatencySample(current.latencyHistory, {
    timestampMs,
    latencyMs: null,
  });
  const next = new Map(state);
  next.set(sessionId, {
    lastSuccessMs: current.lastSuccessMs,
    latencyMs: null,
    latencyHistory,
    latencyWarning: initialLatencyWarningState,
  });
  return next;
}

export function clearLiveHostLatency(
  state: LiveHostTelemetryState,
  sessionId: string,
): LiveHostTelemetryState {
  return state.has(sessionId)
    ? new Map([...state].filter(([id]) => id !== sessionId))
    : state;
}

/** Owns volatile RTT/health samples separately from durable host session state. */
export function useLiveHostTelemetry() {
  const [state, setState] = useState<LiveHostTelemetryState>(() => new Map());
  const stateRef = useRef(state);
  stateRef.current = state;

  const recordLatency = useCallback((sessionId: string, latencyMs: number) => {
    const next = recordLiveHostLatency(stateRef.current, sessionId, latencyMs);
    if (next === stateRef.current) return false;
    stateRef.current = next;
    setState(next);
    return true;
  }, []);

  const recordLatencyOutage = useCallback((sessionId: string) => {
    const next = recordLiveHostLatencyOutage(stateRef.current, sessionId);
    if (next === stateRef.current) return false;
    stateRef.current = next;
    setState(next);
    return true;
  }, []);

  const clearLatency = useCallback((sessionId: string) => {
    const next = clearLiveHostLatency(stateRef.current, sessionId);
    if (next === stateRef.current) return false;
    stateRef.current = next;
    setState(next);
    return true;
  }, []);

  const get = useCallback(
    (sessionId: string): LiveHostTelemetry =>
      state.get(sessionId) ?? emptyTelemetry,
    [state],
  );

  return useMemo(
    () => ({ state, get, recordLatency, recordLatencyOutage, clearLatency }),
    [clearLatency, get, recordLatency, recordLatencyOutage, state],
  );
}
