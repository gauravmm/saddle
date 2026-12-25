import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppState } from 'react-native';
import type { AppSessionProjection } from 'react-native-saddle-ssh';
import { useLiveHostMonitoring } from '../src/hooks/useLiveHostMonitoring';
import {
  startBackgroundMonitoring,
  stopBackgroundMonitoring,
  updateMonitoringCounts,
} from '../src/services/backgroundMonitoring';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('../src/services/backgroundMonitoring', () => ({
  startBackgroundMonitoring: jest.fn(async () => {}),
  stopBackgroundMonitoring: jest.fn(async () => {}),
  updateMonitoringCounts: jest.fn(async () => {}),
}));
jest.mock('../src/services/latencyDiagnostics', () => ({
  flushLatencyDiagnosticWrites: jest.fn(async () => {}),
}));
jest.mock('../src/services/networkDiagnostics', () => ({
  recordNetworkDiagnostic: jest.fn(),
}));

test('alerts never start monitoring and turning them off stops monitoring without destroying a host', async () => {
  const disconnect = jest.fn();
  const setRuntimeMonitoringState = jest.fn();
  const client = { disconnect, setMonitoringState: setRuntimeMonitoringState };
  let change!: (state: string) => void;
  const remove = jest.fn();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, handler) => {
      change = handler as typeof change;
      return { remove };
    });
  function Harness({ enabled }: { enabled: boolean }) {
    useLiveHostMonitoring({
      sessions: [{ connectionStatus: 'ready' } as AppSessionProjection],
      alertsEnabled: enabled,
      restoreComplete: true,
      hostsVisible: true,
      setRuntimeMonitoringState: client.setMonitoringState,
      onBackgroundMonitoringError: error => {
        throw error;
      },
    });
    return null;
  }
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<Harness enabled />);
  });
  expect(startBackgroundMonitoring).not.toHaveBeenCalled();
  expect(updateMonitoringCounts).toHaveBeenCalledWith(1, 0, 0);
  await act(async () => {
    change('background');
  });
  expect(setRuntimeMonitoringState).toHaveBeenLastCalledWith(false, true);
  await act(async () => {
    renderer.update(<Harness enabled={false} />);
  });
  expect(stopBackgroundMonitoring).toHaveBeenCalledTimes(1);
  await act(async () => {
    change('active');
  });
  expect(setRuntimeMonitoringState).toHaveBeenLastCalledWith(true, true);
  await act(async () => renderer.update(<Harness enabled />));
  expect(startBackgroundMonitoring).not.toHaveBeenCalled();
  await act(async () => {
    renderer.unmount();
  });
  expect(disconnect).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalled();
  jest.restoreAllMocks();
});

test('notification counts follow connection and fresh blocked terminals without restarting monitoring', async () => {
  jest.clearAllMocks();
  const session = (connectionStatus: AppSessionProjection['connectionStatus'], fresh = true) => ({
    connectionStatus,
    hostState: {
      freshness: fresh ? 'fresh' : 'stale',
      snapshot: {
        agents: [
          { terminal_id: 'a', agent_status: 'blocked' },
          { terminal_id: 'a', agent_status: 'blocked' },
          { terminal_id: 'b', agent_status: 'done' },
          { terminal_id: 'c', agent_status: 'working', agent: 'codex', terminal_title: '[ ! ] Action Required | Review' },
        ],
      },
    },
  } as AppSessionProjection);
  function Harness({ sessions }: { sessions: AppSessionProjection[] }) {
    useLiveHostMonitoring({
      sessions, alertsEnabled: true, restoreComplete: true, hostsVisible: false,
      setRuntimeMonitoringState: jest.fn(), onBackgroundMonitoringError: error => { throw error; },
    });
    return null;
  }
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<Harness sessions={[session('ready'), session('reconnecting')]} />); });
  expect(updateMonitoringCounts).toHaveBeenLastCalledWith(1, 1, 2);
  const gateway = (selected: boolean) => {
    const source = session('ready');
    source.paneRoutes = { remote: { ownerSessionId: 'direct', ownerPaneId: 'local', selected } };
    source.hostState!.snapshot!.agents = [{
      pane_id: 'remote', terminal_id: 'lab/a', agent_status: 'blocked',
      workspace_id: 'lab', tab_id: 'tab', focused: false, revision: 1,
    }];
    return source;
  };
  await act(async () => renderer.update(<Harness sessions={[gateway(false), session('ready')]} />));
  expect(updateMonitoringCounts).toHaveBeenLastCalledWith(2, 0, 2);
  await act(async () => renderer.update(<Harness sessions={[gateway(true), session('reconnecting')]} />));
  expect(updateMonitoringCounts).toHaveBeenLastCalledWith(1, 1, 1);
  const source = gateway(true);
  const duplicate = gateway(true);
  const evidence = {
    logicalId: 'core:lab/t1', forwarded: true, selected: false, attached: false, eligible: true, ticket: 'via',
  };
  source.terminalRoutes = { remote: evidence };
  duplicate.terminalRoutes = { remote: { ...evidence, ticket: 'direct', forwarded: false } };
  duplicate.hostState!.snapshot!.agents[0].terminal_id = 't1';
  await act(async () => renderer.update(<Harness sessions={[source, duplicate]} />));
  expect(updateMonitoringCounts).toHaveBeenLastCalledWith(2, 0, 1);
  source.terminalRoutes = { remote: { ...evidence, eligible: false } };
  await act(async () => renderer.update(<Harness sessions={[source]} />));
  expect(updateMonitoringCounts).toHaveBeenLastCalledWith(1, 0, 0);
  await act(async () => renderer.update(<Harness sessions={[session('disconnected'), session('error')]} />));
  expect(updateMonitoringCounts).toHaveBeenLastCalledWith(0, 2, 0);
  await act(async () => renderer.update(<Harness sessions={[session('connected', false)]} />));
  expect(updateMonitoringCounts).toHaveBeenLastCalledWith(1, 0, 0);
  expect(startBackgroundMonitoring).not.toHaveBeenCalled();
  expect(stopBackgroundMonitoring).not.toHaveBeenCalled();
  await act(async () => renderer.update(<Harness sessions={[]} />));
  expect(stopBackgroundMonitoring).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());
});
