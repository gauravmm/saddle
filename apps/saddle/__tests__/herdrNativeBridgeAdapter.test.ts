jest.mock('../../../packages/react-native-saddle-ssh/src/generated-entry', () => ({
  ...require('../test-support/nativeGithubEnums').nativeGithubEnums,
  closeHerdrEventSubscription: jest.fn(),
  closeAllHerdrTerminalBridges: jest.fn(),
  closeHerdrTerminalBridge: jest.fn(),
  herdrTerminalInput: jest.fn(),
  herdrTerminalResize: jest.fn(),
  herdrTerminalScroll: jest.fn(),
  herdrControlRequest: jest.fn().mockResolvedValue({ tag: 'Ok' }),
  createHostRuntime: jest.fn(),
  AppCore: jest.fn(),
  AppConnectionStatus: { Connecting: 0, Connected: 1, Ready: 2, Reconnecting: 3, Disconnected: 4, Error: 5 },
  ReverseControlState: { Off: 0, RestartRequired: 1, Recovering: 2, Connected: 3 },
  GitDiffContext: { Compact: 0, Expanded: 1, Full: 2 },
  GitDiffRowKind: {
    Header: 0,
    Hunk: 1,
    Context: 2,
    Addition: 3,
    Deletion: 4,
    Meta: 5,
  },
  HerdrInstallationStatus: { Installed: 0, Missing: 1, CustomCommandMissing: 2 },
  HerdrInstallOutcome: { Succeeded: 0, Cancelled: 1 },
  HostSshCredential: {
    Password: { new: jest.fn(inner => ({ tag: 'Password', inner })) },
    Key: { new: jest.fn(inner => ({ tag: 'Key', inner })) },
  },
  HostRuntimeEvent_Tags: {
    SshShellDirectoryChanged: 'SshShellDirectoryChanged',
    ConnectionStateChanged: 'ConnectionStateChanged',
    ReconnectScheduled: 'ReconnectScheduled',
    Reconnected: 'Reconnected',
    TerminalStateChanged: 'TerminalStateChanged',
    HostStateChanged: 'HostStateChanged',
    Herdr: 'Herdr',
    EventSubscriptionClosed: 'EventSubscriptionClosed',
    EventSubscriptionRestored: 'EventSubscriptionRestored',
    Diagnostic: 'Diagnostic',
    FatalError: 'FatalError',
  },
  RuntimeDiagnosticOperation: {
    SshConnect: 0,
    SshReconnect: 1,
    SshReconnectFast: 2,
    SshReconnectPersistent: 3,
    HostLatencyProbe: 4,
    HerdrRequest: 5,
    HerdrRecovery: 6,
    TerminalAttach: 7,
    TerminalRecovery: 8,
    SshShellRecovery: 9,
    EventStreamRecovery: 10,
  },
  RuntimeDiagnosticOutcome: { Succeeded: 0, Failed: 1, Started: 2 },
  HerdrControlRequest: {
    AgentStart: { new: jest.fn(inner => ({ tag: 'AgentStart', inner })) },
    PaneGet: { new: jest.fn(inner => ({ tag: 'PaneGet', inner })) },
    WorkspaceFocus: {
      new: jest.fn(inner => ({ tag: 'WorkspaceFocus', inner })),
    },
    AgentFocus: { new: jest.fn(inner => ({ tag: 'AgentFocus', inner })) },
  },
  HerdrControlResult_Tags: {
    Pong: 'Pong',
    SessionSnapshot: 'SessionSnapshot',
    WorkspaceCreated: 'WorkspaceCreated',
    WorkspaceInfo: 'WorkspaceInfo',
    TabCreated: 'TabCreated',
    TabInfo: 'TabInfo',
    PaneInfo: 'PaneInfo',
    PaneRead: 'PaneRead',
    AgentStarted: 'AgentStarted',
    AgentInfo: 'AgentInfo',
    AgentPrompted: 'AgentPrompted',
    PaneZoom: 'PaneZoom',
    Ok: 'Ok',
  },
  HerdrAgentKind: { Claude: 0, Codex: 1, OpenCode: 2 },
  HerdrAgentSessionKind: { Id: 0, Path: 1 },
  HerdrAgentStatus: { Idle: 0, Working: 1, Blocked: 2, Done: 3, Unknown: 4 },
  HostSyncStatus: { Idle: 0, Syncing: 1, Synced: 2, Error: 3 },
  HostFreshness: { Loading: 0, Fresh: 1, Stale: 2, Unavailable: 3 },
  HostConnectionState: {
    Disconnected: 0,
    Connecting: 1,
    Connected: 2,
    Reconnecting: 3,
    Disconnecting: 4,
    Failed: 5,
  },
  HostTerminalState: {
    Opening: 0,
    Attached: 1,
    Restoring: 2,
    Closed: 3,
    Failed: 4,
  },
  SshErrorCode: {
    AuthenticationFailed: 0,
    HostKeyUnknown: 1,
    HostKeyChanged: 2,
    UnsupportedHostCertificate: 3,
    ConnectionRefused: 4,
    ConnectionTimeout: 5,
    HostUnreachable: 6,
    ChannelUnavailable: 7,
    SessionClosed: 8,
    InvalidPrivateKey: 9,
    SftpFailure: 10,
    InvalidRequest: 11,
    Unknown: 12,
  },
  HerdrSplitDirection: { Right: 0, Down: 1 },
  HerdrTabLaunch: {
    Shell: { new: jest.fn(() => ({ tag: 'Shell' })) },
    Agent: { new: jest.fn(inner => ({ tag: 'Agent', inner })) },
    Command: { new: jest.fn(inner => ({ tag: 'Command', inner })) },
  },
  HerdrTabLaunchResult_Tags: {
    Created: 'Created',
    LaunchFailed: 'LaunchFailed',
  },
  HerdrTabLaunchStage: { AgentStart: 0, CommandInput: 1 },
  HerdrTerminalControlEvent_Tags: {
    Closed: 'Closed',
  },
  HerdrEvent_Tags: {
    WorkspaceCreated: 'WorkspaceCreated',
    WorkspaceUpdated: 'WorkspaceUpdated',
    WorkspaceMetadataUpdated: 'WorkspaceMetadataUpdated',
    WorkspaceClosed: 'WorkspaceClosed',
    WorkspaceRenamed: 'WorkspaceRenamed',
    WorkspaceMoved: 'WorkspaceMoved',
    WorkspaceReordered: 'WorkspaceReordered',
    WorkspaceFocused: 'WorkspaceFocused',
    WorktreeCreated: 'WorktreeCreated',
    WorktreeOpened: 'WorktreeOpened',
    WorktreeRemoved: 'WorktreeRemoved',
    TabCreated: 'TabCreated',
    TabClosed: 'TabClosed',
    TabFocused: 'TabFocused',
    TabRenamed: 'TabRenamed',
    TabMoved: 'TabMoved',
    PaneCreated: 'PaneCreated',
    PaneUpdated: 'PaneUpdated',
    PaneClosed: 'PaneClosed',
    PaneFocused: 'PaneFocused',
    PaneExited: 'PaneExited',
    PaneMoved: 'PaneMoved',
    PaneOutputChanged: 'PaneOutputChanged',
    PaneAgentDetected: 'PaneAgentDetected',
    PaneAgentStatusChanged: 'PaneAgentStatusChanged',
    LayoutUpdated: 'LayoutUpdated',
    ProtocolUnknown: 'ProtocolUnknown',
    ProtocolInvalid: 'ProtocolInvalid',
  },
  pairHost: jest.fn(),
  prepareHerdrTerminalBridge: jest.fn().mockResolvedValue(undefined),
  setHerdrEventSink: jest.fn(),
  setHerdrTerminalEventSink: jest.fn(),
  setHostRuntimeEventSink: jest.fn(),
  setTrustedHostKeys: jest.fn(),
  startHerdrEventSubscription: jest.fn().mockResolvedValue(undefined),
  startHerdrTerminalBridge: jest.fn().mockResolvedValue(undefined),
}));

import { createHostRuntime, NativeAppCore, HerdrAgentKind } from '../../../packages/react-native-saddle-ssh/src';
const mockGenerated = jest.requireMock(
  '../../../packages/react-native-saddle-ssh/src/generated-entry',
);

const mockRuntimeEventSink =
  mockGenerated.setHostRuntimeEventSink.mock.calls[0][0];

describe('native HostRuntime adapter', () => {
  it.each([
    ['discoverGithubRepository', ['/repo']],
    ['githubRepositoryDetails', [{}]],
    ['githubRepositoryCounts', [{}]],
    ['githubPage', [{}, 'commits', 1]],
    ['githubEntry', [{}, 'commits', 'abc']],
    ['githubFiles', [{}, 'abc', false, 1]],
    ['githubResource', [{}, 'commitChecks', 'abc', 1]],
    ['githubComments', [{}, 7, 1]],
    ['githubPrepareAsset', [{}, '1', 'app.apk']],
    ['githubPostComment', [{}, 7, 'reply']],
    ['githubMutate', [{}, 'createIssue', '', 'title', 'body']],
  ] as const)('preserves SSH diagnostics for %s without replaying the call', async (operation, args) => {
    const call = jest.fn().mockRejectedValue({
      tag: 'SshConnectionFailure',
      inner: { code: mockGenerated.SshErrorCode.ChannelUnavailable, message: 'server refused session channel' },
    });
    const native = {
      runtimeId: () => 'github-errors',
      status: () => ({ generation: 4n }),
      [operation]: call,
    };
    mockGenerated.createHostRuntime.mockReturnValueOnce(native);
    const runtime = createHostRuntime({
      runtimeId: 'github-errors',
      ssh: { host: 'host.test', port: 22, username: 'me', authMode: 'password', secret: 'secret' },
      jumpHosts: [], sessionName: 'main', herdrCommand: 'herdr',
    });
    const invoke = runtime[operation] as (...values: readonly unknown[]) => Promise<unknown>;
    await expect(invoke.apply(runtime, [...args])).rejects.toMatchObject({
      name: 'HostRuntimeError',
      nativeTag: 'SshConnectionFailure',
      code: 'CHANNEL_UNAVAILABLE',
      message: `${operation} [CHANNEL_UNAVAILABLE]: server refused session channel`,
      operation, runtimeId: 'github-errors', generation: 4n,
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each([undefined, true, false])('passes the Herdr mode to Rust with an enabled default: %s', enabled => {
    const rustRuntime = {
      runtimeId: () => `herdr-mode-${enabled}`,
      runtimeIncarnation: () => 1n,
      herdrEnabled: () => enabled !== false,
    };
    mockGenerated.createHostRuntime.mockReturnValueOnce(rustRuntime);
    const runtime = createHostRuntime({
      runtimeId: rustRuntime.runtimeId(),
      ssh: { host: 'host.test', port: 22, username: 'me', authMode: 'password', secret: 'secret' },
      jumpHosts: [], sessionName: '', herdrCommand: 'herdr', herdrEnabled: enabled,
    });
    expect(mockGenerated.createHostRuntime).toHaveBeenCalledWith(expect.objectContaining({ herdrEnabled: enabled !== false }));
    expect(runtime.herdrEnabled).toBe(enabled !== false);
  });

  it('preserves the reviewed command and prepares the chosen terminal before waiting for completion', async () => {
    const command = 'download installer\nrun installer';
    const rustRuntime = {
      runtimeId: () => 'installer-host',
      runtimeIncarnation: () => 1n,
      herdrSetup: jest.fn(async () => ({ status: mockGenerated.HerdrInstallationStatus.Missing, installCommand: command })),
      prepareHerdrInstallation: jest.fn(),
      installHerdr: jest.fn(async () => mockGenerated.HerdrInstallOutcome.Succeeded),
    };
    mockGenerated.createHostRuntime.mockReturnValueOnce(rustRuntime);
    const runtime = createHostRuntime({ runtimeId: 'installer-host', ssh: { host: 'host', port: 22, username: 'me', authMode: 'password', secret: 'test' }, jumpHosts: [], sessionName: 'main', herdrCommand: 'herdr' });
    await expect(runtime.herdrSetup()).resolves.toEqual({ status: 'missing', installCommand: command });
    expect(rustRuntime.installHerdr).not.toHaveBeenCalled();
    runtime.prepareHerdrInstallation('install-one');
    expect(rustRuntime.prepareHerdrInstallation).toHaveBeenCalledWith('install-one');
    await expect(runtime.installHerdr('install-one')).resolves.toBe('succeeded');
    expect(rustRuntime.installHerdr).toHaveBeenCalledWith('install-one');
    expect(rustRuntime.installHerdr).toHaveBeenCalledTimes(1);
  });
  it('preserves the underlying Git failure when opening a changed file', async () => {
    const detail = 'git diff failed: fish: Missing end to balance this if statement';
    const rustRuntime = {
      runtimeId: () => 'git-error-runtime',
      runtimeIncarnation: () => 1n,
      gitDiffReview: jest.fn().mockRejectedValue(Object.assign(
        new Error('HostRuntimeError.GitFailure'),
        { tag: 'GitFailure', inner: Object.freeze([detail]) },
      )),
    };
    mockGenerated.createHostRuntime.mockReturnValueOnce(rustRuntime);
    const runtime = createHostRuntime({
      runtimeId: 'git-error-runtime',
      ssh: { host: 'host.test', port: 22, username: 'me', authMode: 'password', secret: 'secret' },
      jumpHosts: [], sessionName: 'main', herdrCommand: 'herdr',
    });
    try {
      await expect(runtime.gitDiff(
        { root: '/repo', hasHead: true },
        { path: 'src/file.tsx', absolutePath: '/repo/src/file.tsx', originalPath: null, indexStatus: ' ', worktreeStatus: 'M' },
        'compact',
      )).rejects.toMatchObject({
        name: 'HostRuntimeError', message: detail, nativeTag: 'GitFailure',
      });
    } finally {
      runtime.detach();
    }
  });

  it('sends the agent kind and exact new pane through the native control adapter', async () => {
    const controlRequest = jest.fn().mockResolvedValue({
      tag: 'AgentStarted', inner: { agent: { paneId: 'p1', agentStatus: 0 }, argv: ['codex'] },
    });
    mockGenerated.createHostRuntime.mockReturnValueOnce({
      runtimeId: () => 'launch', runtimeIncarnation: () => 1n, controlRequest,
    });
    const runtime = createHostRuntime({
      runtimeId: 'launch',
      ssh: { host: 'host.test', port: 22, username: 'me', authMode: 'password', secret: 'secret' },
      jumpHosts: [], sessionName: 'main', herdrCommand: 'herdr',
    });
    try {
      await expect(runtime.requestHerdrApi({
        method: 'agent.start', params: { pane_id: 'p1', kind: 'codex' },
      })).resolves.toMatchObject({ type: 'agent_started', argv: ['codex'] });
      expect(controlRequest).toHaveBeenCalledWith({
        tag: 'AgentStart', inner: { paneId: 'p1', name: 'codex', args: [], kind: mockGenerated.HerdrAgentKind.Codex },
      });
    } finally {
      runtime.detach();
    }
  });

  it('gets one pane and its scroll metadata without refreshing host state', async () => {
    const rustRuntime = {
      runtimeId: () => 'pane-get-runtime',
      runtimeIncarnation: () => 1n,
      controlRequest: jest.fn().mockResolvedValue({
        tag: 'PaneInfo',
        inner: { pane: {
          paneId: 'p1', terminalId: 'term1', workspaceId: 'w1', tabId: 't1',
          focused: true, agentStatus: mockGenerated.HerdrAgentStatus.Working, revision: 1,
          scroll: { offsetFromBottom: 3, maxOffsetFromBottom: 100, viewportRows: 30 },
        } },
      }),
      refreshState: jest.fn(),
    };
    mockGenerated.createHostRuntime.mockReturnValueOnce(rustRuntime);
    const runtime = createHostRuntime({
      runtimeId: 'pane-get-runtime',
      ssh: { host: 'host.test', port: 22, username: 'me', authMode: 'password', secret: 'secret' },
      jumpHosts: [], sessionName: 'main', herdrCommand: 'herdr',
    });
    try {
      await expect(runtime.requestHerdrApi({ method: 'pane.get', params: { pane_id: 'p1' } })).resolves.toMatchObject({
        type: 'pane_info', pane: {
          pane_id: 'p1', scroll: { offset_from_bottom: 3, max_offset_from_bottom: 100, viewport_rows: 30 },
        },
      });
      expect(rustRuntime.controlRequest).toHaveBeenCalledWith({ tag: 'PaneGet', inner: { paneId: 'p1' } });
      expect(rustRuntime.refreshState).not.toHaveBeenCalled();
    } finally {
      runtime.detach();
    }
  });

  it('preserves the native reason when runtime creation rejects a duplicate host', () => {
    mockGenerated.createHostRuntime.mockImplementationOnce(() => {
      throw { tag: 'InvalidConfiguration', inner: ['host runtime thinker already exists'] };
    });
    expect(() => createHostRuntime({
      runtimeId: 'thinker',
      ssh: { host: 'thinker', port: 22, username: 'test', authMode: 'password', secret: 'test' },
      jumpHosts: [], sessionName: 'main', herdrCommand: 'herdr',
    })).toThrow('host runtime thinker already exists');
  });

  it('exposes semantic HostRuntime operations and typed lifecycle events', async () => {
    const nativeState = {
      revision: 7n,
      connectionGeneration: 3n,
      syncGeneration: 2n,
      syncStatus: 2,
      freshness: 1,
      lastSyncedAtMs: 1234n,
      needsResync: false,
      focus: { workspaceId: 'w1', tabId: 't1', paneId: 'p1' },
    };
    const rustRuntime = {
      runtimeId: jest.fn(() => 'runtime-1'),
      runtimeIncarnation: jest.fn(() => 1n),
      connect: jest.fn().mockResolvedValue(undefined),
      disconnect: jest.fn().mockResolvedValue(undefined),
      controlRequest: jest.fn().mockResolvedValue({ tag: 'Ok' }),
      hostState: jest.fn(() => nativeState),
      refreshState: jest.fn().mockResolvedValue(nativeState),
    };
    mockGenerated.createHostRuntime.mockReturnValueOnce(rustRuntime);
    const handler = jest.fn();
    const runtime = createHostRuntime(
      {
        runtimeId: 'runtime-1',
        ssh: {
          host: 'host.test',
          port: 22,
          username: 'me',
          authMode: 'password',
          secret: 'secret',
        },
        jumpHosts: [],
        sessionName: 'main',
        herdrCommand: 'herdr',
      },
      handler,
    );

    await runtime.connect();
    await expect(
      runtime.requestHerdrApi({
        method: 'workspace.focus',
        params: { workspace_id: 'w1' },
      }),
    ).resolves.toEqual({ type: 'ok' });
    mockRuntimeEventSink.event({
      tag: 'ConnectionStateChanged',
      inner: {
        runtimeId: 'runtime-1',
        status: {
          state: mockGenerated.HostConnectionState.Connected,
          generation: 3n,
          reconnectAttempt: 0,
        },
      },
    });
    mockRuntimeEventSink.event({
      tag: 'TerminalStateChanged',
      inner: {
        runtimeId: 'runtime-1',
        terminalId: 'terminal-1',
        state: mockGenerated.HostTerminalState.Restoring,
        reconnectAttempt: 2n,
        retrying: true,
        error: 'channel closed',
      },
    });
    mockRuntimeEventSink.event({
      tag: 'HostStateChanged',
      inner: {
        runtimeId: 'runtime-1',
        state: nativeState,
        agentStatusTransitions: [
          {
            paneId: 'p1',
            previous: mockGenerated.HerdrAgentStatus.Working,
            current: mockGenerated.HerdrAgentStatus.Blocked,
            revision: 7n,
          },
        ],
      },
    });
    mockRuntimeEventSink.event({
      tag: 'Diagnostic',
      inner: {
        runtimeId: 'runtime-1',
        diagnostic: {
          operation: mockGenerated.RuntimeDiagnosticOperation.HostLatencyProbe,
          durationMs: 43,
          transportDurationMs: 42,
          outcome: mockGenerated.RuntimeDiagnosticOutcome.Succeeded,
        },
      },
    });

    expect(rustRuntime.connect).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenNthCalledWith(1, {
      type: 'connection-state',
      state: 'connected',
      generation: 3,
      reconnectAttempt: 0,
      error: undefined,
    });
    expect(handler).toHaveBeenNthCalledWith(2, {
      type: 'terminal-state',
      terminalId: 'terminal-1',
      state: 'restoring',
      reconnectAttempt: 2,
      retrying: true,
      error: 'channel closed',
    });
    expect(runtime.hostState()).toEqual({
      revision: 7,
      connectionGeneration: 3,
      syncGeneration: 2,
      syncStatus: 'synced',
      freshness: 'fresh',
      error: undefined,
      lastSyncedAtMs: 1234,
      lastEventAtMs: undefined,
      needsResync: false,
      focus: { workspaceId: 'w1', tabId: 't1', paneId: 'p1' },
      snapshot: undefined,
    });
    expect(handler).toHaveBeenNthCalledWith(3, {
      type: 'host-state',
      state: runtime.hostState(),
      agentStatusTransitions: [
        {
          paneId: 'p1',
          previous: 'working',
          current: 'blocked',
          revision: 7,
        },
      ],
    });
    expect(handler).toHaveBeenNthCalledWith(4, {
      type: 'diagnostic',
      diagnostic: {
        operation: 'host-latency-probe',
        durationMs: 43,
        transportDurationMs: 42,
        outcome: 'succeeded',
        terminalId: undefined,
        error: undefined,
      },
    });

    for (const [state, expected] of [
      [mockGenerated.HostConnectionState.Disconnected, 'disconnected'],
      [mockGenerated.HostConnectionState.Connecting, 'connecting'],
      [mockGenerated.HostConnectionState.Connected, 'connected'],
      [mockGenerated.HostConnectionState.Reconnecting, 'reconnecting'],
      [mockGenerated.HostConnectionState.Disconnecting, 'disconnecting'],
      [mockGenerated.HostConnectionState.Failed, 'failed'],
    ] as const) {
      mockRuntimeEventSink.event({
        tag: 'ConnectionStateChanged',
        inner: {
          runtimeId: 'runtime-1',
          status: { state, generation: 4n, reconnectAttempt: 1 },
        },
      });
      expect(handler).toHaveBeenLastCalledWith({
        type: 'connection-state',
        state: expected,
        generation: 4,
        reconnectAttempt: 1,
        error: undefined,
      });
    }

    for (const [state, expected] of [
      [mockGenerated.HostTerminalState.Opening, 'opening'],
      [mockGenerated.HostTerminalState.Attached, 'attached'],
      [mockGenerated.HostTerminalState.Restoring, 'restoring'],
      [mockGenerated.HostTerminalState.Closed, 'closed'],
      [mockGenerated.HostTerminalState.Failed, 'failed'],
    ] as const) {
      mockRuntimeEventSink.event({
        tag: 'TerminalStateChanged',
        inner: {
          runtimeId: 'runtime-1',
          terminalId: 'terminal-1',
          state,
          reconnectAttempt: 1n,
          retrying: true,
        },
      });
      expect(handler).toHaveBeenLastCalledWith({
        type: 'terminal-state',
        terminalId: 'terminal-1',
        state: expected,
        reconnectAttempt: 1,
        retrying: true,
        error: undefined,
      });
    }
  });

  it.each(['Working', 'Done', 'Idle'] as const)(
    'delivers a newer %s status after blocked without requiring a pane revision change',
    finalStatus => {
      mockGenerated.createHostRuntime.mockReturnValueOnce({
        runtimeId: () => 'status-runtime', runtimeIncarnation: () => 1n,
      });
      const handler = jest.fn();
      const runtime = createHostRuntime({
        runtimeId: 'status-runtime',
        ssh: { host: 'host.test', port: 22, username: 'me', authMode: 'password', secret: 'test' },
        jumpHosts: [], sessionName: 'main', herdrCommand: 'herdr',
      }, handler);
      for (const [index, status] of ['Working', 'Blocked', finalStatus].entries()) {
        const pane = {
          paneId: 'p1', terminalId: 'term-1', workspaceId: 'w1', tabId: 't1',
          agent: 'codex', focused: true, revision: 1,
          agentStatus: mockGenerated.HerdrAgentStatus[status],
        };
        mockRuntimeEventSink.event({
          tag: 'HostStateChanged',
          inner: {
            runtimeId: 'status-runtime', agentStatusTransitions: [],
            state: {
              revision: BigInt(index + 1), connectionGeneration: 1n, syncGeneration: 1n,
              syncStatus: 2, freshness: 1, needsResync: false, focus: {},
              snapshot: { version: 'test', protocol: 22, agents: [pane], panes: [pane],
                tabs: [], workspaces: [], layouts: [] },
            },
          },
        });
        const event = handler.mock.calls.at(-1)?.[0];
        expect(event.state.snapshot.agents[0].agent_status).toBe(status.toLowerCase());
        expect(event.state.snapshot.panes[0].agent_status).toBe(status.toLowerCase());
      }
      runtime.detach();
    },
  );

  it('logs and unwraps typed HostRuntime connection failures', async () => {
    const nativeError = {
      tag: 'SshTransportFailure',
      inner: ['SSH key exchange failed'],
    };
    const rustRuntime = {
      runtimeId: jest.fn(() => 'runtime-failing'),
      connect: jest.fn().mockRejectedValue(nativeError),
    };
    mockGenerated.createHostRuntime.mockReturnValueOnce(rustRuntime);
    const runtime = createHostRuntime({
      runtimeId: 'runtime-failing',
      ssh: {
        host: 'host.test',
        port: 22,
        username: 'me',
        authMode: 'password',
        secret: 'secret',
      },
      jumpHosts: [],
      sessionName: 'main',
      herdrCommand: 'herdr',
    });
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    await expect(runtime.connect()).rejects.toMatchObject({
      name: 'HostRuntimeError',
      message: 'SSH key exchange failed',
      nativeTag: 'SshTransportFailure',
    });
    expect(consoleError).toHaveBeenCalledWith(
      '[WhipSsh] host runtime connect failed',
      {
        runtimeId: 'runtime-failing',
        tag: 'SshTransportFailure',
        message: 'SSH key exchange failed',
      },
    );
    consoleError.mockRestore();
  });

  it.each([
    [
      'AuthenticationFailure',
      ['permission denied'],
      'AUTHENTICATION_FAILED',
      'permission denied',
    ],
    [
      'SshConnectionFailure',
      {
        code: mockGenerated.SshErrorCode.ConnectionRefused,
        message: 'connection refused',
      },
      'CONNECTION_REFUSED',
      'connection refused',
    ],
    [
      'HerdrUnavailable',
      ['Herdr socket unavailable'],
      'HERDR_UNAVAILABLE',
      'Herdr socket unavailable',
    ],
    [
      'TransferCancelled',
      ['transfer cancelled'],
      'TRANSFER_CANCELLED',
      'transfer cancelled',
    ],
  ] as const)(
    'projects %s to a stable code',
    async (tag, inner, code, message) => {
      const rustRuntime = {
        runtimeId: jest.fn(() => `runtime-${tag}`),
        connect: jest.fn().mockRejectedValue({ tag, inner }),
      };
      mockGenerated.createHostRuntime.mockReturnValueOnce(rustRuntime);
      const runtime = createHostRuntime({
        runtimeId: `runtime-${tag}`,
        ssh: {
          host: 'host.test',
          port: 22,
          username: 'me',
          authMode: 'password',
          secret: 'secret',
        },
        jumpHosts: [],
        sessionName: 'main',
        herdrCommand: 'herdr',
      });
      const consoleError = jest
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      await expect(runtime.connect()).rejects.toMatchObject({
        code,
        message,
        nativeTag: tag,
      });
      consoleError.mockRestore();
    },
  );

  it('projects a typed native partial tab-launch outcome without string parsing', async () => {
    const tab = {
      tabId: 'tab-1',
      workspaceId: 'workspace-1',
      number: 1,
      label: 'Codex',
      focused: true,
      paneCount: 1,
      agentStatus: mockGenerated.HerdrAgentStatus.Idle,
    };
    const rootPane = {
      paneId: 'pane-1',
      terminalId: 'terminal-1',
      workspaceId: 'workspace-1',
      tabId: 'tab-1',
      focused: true,
      agentStatus: mockGenerated.HerdrAgentStatus.Idle,
      revision: 1n,
    };
    const rustRuntime = {
      runtimeId: jest.fn(() => 'runtime-launch'),
      createTabWithLaunch: jest.fn().mockResolvedValue({
        tag: mockGenerated.HerdrTabLaunchResult_Tags.LaunchFailed,
        inner: {
          tab,
          rootPane,
          stage: mockGenerated.HerdrTabLaunchStage.AgentStart,
          failure: {
            kind: 2,
            code: 'AGENT_START_FAILED',
            message: 'agent startup failed',
          },
        },
      }),
    };
    mockGenerated.createHostRuntime.mockReturnValueOnce(rustRuntime);
    const runtime = createHostRuntime({
      runtimeId: 'runtime-launch',
      ssh: {
        host: 'host.test',
        port: 22,
        username: 'me',
        authMode: 'password',
        secret: 'secret',
      },
      jumpHosts: [],
      sessionName: 'main',
      herdrCommand: 'herdr',
    });

    await expect(
      runtime.createTabWithLaunch('workspace-1', 'Codex', {
        type: 'agent',
        kind: 'codex',
      }),
    ).rejects.toMatchObject({
      code: 'TAB_LAUNCH_FAILED',
      launchType: 'agent',
      created: { type: 'tab_created', root_pane: { pane_id: 'pane-1' } },
      nativeFailure: {
        code: 'AGENT_START_FAILED',
        message: 'agent startup failed',
      },
    });
    expect(rustRuntime.createTabWithLaunch).toHaveBeenCalledWith(
      'workspace-1',
      'Codex',
      {
        tag: 'Agent',
        inner: { kind: mockGenerated.HerdrAgentKind.Codex, args: [] },
      },
    );
  });

  it.each([
    ['HostKeyUnknown', 'HOST_KEY_UNKNOWN'],
    ['HostKeyChanged', 'HOST_KEY_CHANGED'],
  ] as const)(
    'projects %s as a structured host-key challenge',
    async (tag, code) => {
      const challenge = {
        host: 'example.com',
        port: 2222,
        keyType: 'ssh-ed25519',
        publicKey: 'ssh-ed25519 AAAA',
        fingerprint: 'SHA256:key',
      };
      const rustRuntime = {
        runtimeId: jest.fn(() => `runtime-${tag}`),
        connect: jest.fn().mockRejectedValue({ tag, inner: [challenge] }),
      };
      mockGenerated.createHostRuntime.mockReturnValueOnce(rustRuntime);
      const runtime = createHostRuntime({
        runtimeId: `runtime-${tag}`,
        ssh: {
          host: 'host.test',
          port: 22,
          username: 'me',
          authMode: 'password',
          secret: 'secret',
        },
        jumpHosts: [],
        sessionName: 'main',
        herdrCommand: 'herdr',
      });
      const consoleError = jest
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);

      await expect(runtime.connect()).rejects.toMatchObject({
        name: 'HostRuntimeError',
        message:
          tag === 'HostKeyUnknown'
            ? 'unknown SSH host key'
            : 'SSH host key changed',
        nativeTag: tag,
        code,
        details: challenge,
      });
      consoleError.mockRestore();
    },
  );

  it('projects an unsupported host certificate without a trust challenge', async () => {
    const rustRuntime = {
      runtimeId: jest.fn(() => 'runtime-host-certificate'),
      connect: jest.fn().mockRejectedValue({
        tag: 'UnsupportedHostCertificate',
      }),
    };
    mockGenerated.createHostRuntime.mockReturnValueOnce(rustRuntime);
    const runtime = createHostRuntime({
      runtimeId: 'runtime-host-certificate',
      ssh: {
        host: 'host.test',
        port: 22,
        username: 'me',
        authMode: 'password',
        secret: 'secret',
      },
      jumpHosts: [],
      sessionName: 'main',
      herdrCommand: 'herdr',
    });
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    await expect(runtime.connect()).rejects.toMatchObject({
      name: 'HostRuntimeError',
      message: 'SSH host certificates are not supported',
      nativeTag: 'UnsupportedHostCertificate',
      code: 'UNSUPPORTED_HOST_CERTIFICATE',
    });
    await expect(runtime.connect()).rejects.not.toHaveProperty('details');
    consoleError.mockRestore();
  });

});


test('Herd projects every host with native labels, hierarchy, pins and agent controls', () => {
  const control = {
    terminalId: 'terminal-1', kind: HerdrAgentKind.Codex, sessionId: 'conversation',
  };
  const nativeCore = {
    view: jest.fn(() => ({
      revision: 5n, activeSessionId: 'host',
      sessions: [{
        id: 'host', hostId: 'profile', connectionStatus: mockGenerated.AppConnectionStatus.Ready,
        reconnectAttempt: 0, selection: {}, agentControls: [control],
        terminalRail: { resumeBlob: '', terminals: [] },
      }],
    })),
    herdView: jest.fn(() => ({
      revision: 5n, hosts: [], agents: [{
        hostId: 'host', hostLabel: 'Host', workspaceLabel: 'Workspace', tabLabel: 'Tab', primaryLabel: 'Tab',
        agent: {
          terminalId: 'terminal-1', paneId: 'pane-1', workspaceId: 'workspace-1', tabId: 'tab-1',
          agent: 'codex', agentStatus: mockGenerated.HerdrAgentStatus.Idle, revision: 1, focused: false,
        },
        control, corePinned: true,
        coreHierarchy: {
          ancestors: [], depth: 0, descendantCount: 0,
          groupStatus: mockGenerated.HerdrAgentStatus.Idle, delegated: false,
        },
      }, {
        hostId: 'other', hostLabel: 'Other', workspaceLabel: 'Docs', tabLabel: 'Build', primaryLabel: 'Docs · Build',
        agent: {
          terminalId: 'terminal-1', paneId: 'pane-1', workspaceId: 'workspace-2', tabId: 'tab-1',
          agent: 'codex', agentStatus: mockGenerated.HerdrAgentStatus.Working, revision: 1, focused: false,
        },
      }],
    })),
  };
  mockGenerated.AppCore.mockImplementation(() => nativeCore);
  const core = new NativeAppCore();
  expect(core.view().sessions[0].agentControls[0]).toBe(control);
  const metadata = [
    { sessionId: 'host', hostLabel: 'Host', address: 'one.example.test' },
    { sessionId: 'other', hostLabel: 'Other', address: 'two.example.test' },
  ];
  const feed = core.herdView(metadata);
  expect(nativeCore.herdView).toHaveBeenCalledWith(metadata);
  expect(feed.agents).toMatchObject([
    { hostId: 'host', corePinned: true, coreHierarchy: { groupStatus: 'idle' } },
    { hostId: 'other', primaryLabel: 'Docs · Build', agent: { agent_status: 'working' } },
  ]);
  expect(feed.agents[0].control).toBe(control);
});
