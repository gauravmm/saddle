import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { LATENCY_HISTORY_WINDOW_MS, useLiveHostTelemetry } from '../src/hooks/useLiveHostTelemetry';
import { useSessionRuntimeTelemetry } from '../src/hooks/useSessionRuntimeTelemetry';
import type { LiveRuntime } from '../src/hooks/sessionRuntimeTypes';
import { recordHostLatencyFailure, recordSlowHostLatency } from '../src/services/latencyDiagnostics';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('../src/services/latencyDiagnostics', () => ({
  SLOW_HOST_LATENCY_MS: 200,
  isSlowHostLatency: (sample: { latencyMs: number }) => sample.latencyMs >= 200,
  recordHostLatencyFailure: jest.fn(async () => {}),
  recordSlowHostLatency: jest.fn(async () => {}),
}));
jest.mock('../src/services/networkDiagnostics', () => ({ recordNetworkDiagnostic: jest.fn() }));
jest.mock('../src/services/performanceTrace', () => ({
  beginAppPerformanceTrace: jest.fn(() => ({})),
  endAppPerformanceTrace: jest.fn(),
}));

test('only successful probes advance last seen, including outages longer than the chart window', () => {
  jest.useFakeTimers();
  const client = { setMonitoringState: jest.fn() };
  const runtime = { client, latencyDiagnosticFailureRecorded: false } as unknown as LiveRuntime;
  const runtimesRef = { current: new Map([['host', runtime]]) };
  let telemetry!: ReturnType<typeof useLiveHostTelemetry>;
  let monitor!: ReturnType<typeof useSessionRuntimeTelemetry>;
  function Harness() {
    telemetry = useLiveHostTelemetry();
    monitor = useSessionRuntimeTelemetry({ runtimesRef, telemetry });
    return null;
  }
  const probe = (ms: number) => monitor.handleLatencyMeasurement('host', runtime, {
    sshRttMs: ms, runtimeOverheadMs: 1, totalMs: ms + 1,
  });
  const fail = () => monitor.handleRuntimeDiagnostic('host', runtime, {
    operation: 'host-latency-probe', durationMs: 300, outcome: 'failed', error: 'timeout',
  });
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(<Harness />); });
  try {
    monitor.setMonitoringState(true, true);
    expect(client.setMonitoringState).toHaveBeenCalledWith(true, true);
    const success = Date.now();
    act(() => { probe(212.8); probe(212.8); probe(212.8); });
    expect(recordSlowHostLatency).toHaveBeenCalledWith('host', expect.objectContaining({ latencyMs: 213 }));
    expect(telemetry.get('host').latencyWarning.active).toBe(true);
    expect(telemetry.get('host').latencyHistory).toHaveLength(2);
    act(() => { fail(); fail(); });
    jest.advanceTimersByTime(LATENCY_HISTORY_WINDOW_MS + 1);
    act(fail);
    expect(telemetry.get('host')).toMatchObject({
      latencyMs: null, lastSuccessMs: success, latencyHistory: [{ latencyMs: null }],
    });
    expect(recordHostLatencyFailure).toHaveBeenCalledTimes(1);
    act(() => { monitor.handleReconnectRecovered('host', runtime); probe(19); });
    expect(telemetry.get('host')).toMatchObject({ latencyMs: 19, lastSuccessMs: Date.now() });
    runtimesRef.current.delete('host');
    act(() => { monitor.clearLatency('host'); probe(30); });
    expect(telemetry.state.has('host')).toBe(false);
  } finally {
    act(() => renderer.unmount());
    jest.useRealTimers();
  }
});
