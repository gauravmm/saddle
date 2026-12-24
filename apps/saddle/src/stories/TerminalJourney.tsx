import { useMemo, useState } from 'react';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SpacesSidebar } from '../hooks/useSpacesSidebar';
import { StableStatusBar } from '../components/AppPlatformBindings';
import { SessionScreen } from '../components/SessionScreen';
import type { TerminalOutput } from '../lib/terminalBridge';
import { TerminalComposerStore } from '../lib/terminalComposerStore';
import { terminalRendererKey } from '../lib/terminalRenderer';
import { defaultDevicePreferences } from '../services/devicePreferences';
import type { HerdrClient } from '../services/HerdrClient';
import type { TerminalSession } from '../terminalSessions';
import { useTheme } from '../theme';
import type { HerdrSnapshot } from '../types';


const workspaceId = 'whip';

// A blinking cursor would differ between two recordings.
const terminalPreferences = {
  ...defaultDevicePreferences.terminal,
  cursorBlink: false,
};
const ignore = () => undefined;
const complete = () => Promise.resolve();

function fixturePrompt(host: string, cwd: string) {
  return `\u001b[38;5;114m${host}\u001b[0m \u001b[38;5;111m${cwd.replace('/home/dev', '~')}\u001b[0m $ `;
}
const prompt = fixturePrompt('orchard', '/home/dev/whip');
const responses: Record<string, readonly string[] | undefined> = {

  '': [],
};
const initialOutput = [
  `${prompt}git status --short`,
  ' M src/components/TerminalScreen.tsx',
  ' M src/lib/terminalInputMode.ts',
  `${prompt}npm run typecheck`,
  '> saddle@0.1.0 typecheck',
  '> tsc --noEmit',
  '\u001b[38;5;114m✓ TypeScript check passed\u001b[0m',
  prompt,
].join('\r\n');

/** Echoes typed text and answers `pwd`, in place of a remote shell. */
class FixtureShell {
  constructor(private readonly host: string, private readonly cwd: string, private readonly clean: boolean) {}
  private emit: ((frame: TerminalOutput) => void) | undefined;
  private line = '';
  private seq = 0;

  open(emit: (frame: TerminalOutput) => void) {
    this.emit = emit;
    this.print(this.clean ? fixturePrompt(this.host, this.cwd) : initialOutput);
  }

  close() {
    this.emit = undefined;
  }

  get attached() {
    return Boolean(this.emit);
  }

  input(data: string) {
    if (data === '\r') {
      const command = this.line.trim();
      this.line = '';
      const output = command === 'pwd' ? [this.cwd] : responses[command] ?? [`${command}: command not found`];
      this.print(['', ...output, fixturePrompt(this.host, this.cwd)].join('\r\n'));
    } else if (data >= ' ') {
      this.line += data;
      this.print(data);
    }
  }

  private print(bytes: string) {
    this.emit?.({
      type: 'terminal.frame',
      seq: ++this.seq,
      encoding: 'utf8',
      width: 80,
      height: 24,
      full: false,
      bytes,
    });
  }
}

/** The parts of a connected host that an open terminal reads, without SSH. */
function fixtureClient(host: string, cwd: string, clean: boolean): HerdrClient {
  const shell = new FixtureShell(host, cwd, clean);
  const write = (data: string) => {
    shell.input(data);
    return Promise.resolve();
  };
  const native = {
    runtimeId: 'fixture-' + host,
    runtimeIncarnation: 1,
    status: () => ({ state: 'connected', generation: 1 }),
    setViewedAgent: ignore,
    subscribeSshShellDirectory: () => ignore,
    sshShellDirectory: ignore,
    discoverGithubRepository: () =>
      Promise.resolve({ status: 'not-github', repository: null }),
    requestHerdrApi: complete,
  };
  return {
    native,
    activeNative: native,
    terminal: {
      localScrollback: true,
      registerInputRenderer: ignore,
      updateInputRenderer: ignore,
      detachInputRenderer: ignore,
      reserveInput: () => ({
        prepare: complete,
        checkActive: ignore,
        finish: ignore,
        bindSubmission: ignore,
        write,
        paste: (parts: string[], enter: boolean) =>
          write(parts.join('')).then(() => (enter ? write('\r') : undefined)),
      }),
      openTerminal: (_id: string, onFrame: (frame: TerminalOutput) => void) => {
        shell.open(onFrame);
        return Promise.resolve({});
      },
      writeToTerminal: (_id: string, data: string) => write(data),
      resizeTerminal: complete,
      scrollTerminal: complete,
      focusTerminal: ignore,
      isTerminalBridgeRetained: () => shell.attached,
      isTerminalBridgeOpening: () => false,
      detachTerminal: () => shell.close(),
      releaseTerminalRenderer: () => shell.close(),
      closeTerminalBridge: () => shell.close(),
      acknowledgeTerminalBatch: ignore,
    },
  } as unknown as HerdrClient;
}

function snapshotFor(labels: readonly string[], cwd: string, terminalId: string): HerdrSnapshot {
  return {
    server: { running: true },
    focused_workspace_id: workspaceId,
    focused_tab_id: 'tab-0',
    focused_pane_id: 'pane-0',
    agents: [],
    layouts: [],
    workspaces: [
      {
        workspace_id: workspaceId,
        number: 1,
        label: cwd.split('/').pop() || '/',
        focused: true,
        pane_count: labels.length,
        tab_count: labels.length,
        active_tab_id: 'tab-0',
        agent_status: 'idle',
      },
    ],
    tabs: labels.map((label, index) => ({
      tab_id: `tab-${index}`,
      workspace_id: workspaceId,
      number: index + 1,
      label,
      focused: index === 0,
      pane_count: 1,
      agent_status: 'idle',
    })),
    panes: labels.map((_label, index) => ({
      pane_id: `pane-${index}`,
      terminal_id: index === 0 ? terminalId : `terminal-${index}`,
      workspace_id: workspaceId,
      tab_id: `tab-${index}`,
      focused: index === 0,
      cwd,
      agent_status: 'idle',
      revision: 1,
    })),
  };
}

/** The app's session screen, attached to a fixture shell on Orchard. */
export function Terminal({
  tab = 'Shell',
  hostId = 'orchard',
  cwd,
  terminalId = 'terminal-0',
  sidebar,
  onExit = ignore,
}: {
  tab?: string;
  hostId?: string;
  cwd?: string;
  terminalId?: string;
  sidebar?: SpacesSidebar;
  onExit?: () => void;
}) {
  const { top } = useSafeAreaInsets();
  const { isDark } = useTheme();
  const [composerStore] = useState(() => new TerminalComposerStore());
  const { client, snapshot, targets, terminalState } = useMemo(() => {
    const session: TerminalSession = {
      terminalId,
      paneId: 'pane-0',
      title: tab,
      kind: 'herdr',
      status: 'connected',
      reconnectAttempt: 0,
    };
    const directory = cwd ?? '/home/dev/whip';
    const fixture = fixtureClient(hostId, directory, !!cwd);
    return {
      client: fixture,
      snapshot: snapshotFor([tab, 'Dev server'], directory, terminalId),
      targets: [
        {
          key: terminalRendererKey(hostId, session.terminalId),
          hostSessionId: hostId,
          client: fixture,
          session,
        },
      ],
      terminalState: {
        sessions: [session],
        activeTerminalId: session.terminalId,
      },
    };
  }, [cwd, hostId, tab, terminalId]);

  // Full-screen terminal is on by default: AppShell then hides the status bar
  // and drops the top inset, which the recorder root has already applied.
  return (
    <View className="flex-1" style={{ marginTop: Platform.OS === 'ios' ? 0 : -top }}>
      <StableStatusBar hidden isDark={isDark} />
      <SessionScreen
        sidebar={sidebar}
        visible
        hostId={hostId}
        hostSessionId={hostId}
        snapshot={snapshot}
        client={client}
        terminalState={terminalState}
        terminalTargets={targets}
        latencyMs={32}
        latencyWarningActive={false}
        terminalPreferences={terminalPreferences}
        terminalControlUsage={defaultDevicePreferences.terminalControlUsage}
        terminalHistory={[]}
        composerStore={composerStore}
        onOpenPane={ignore}
        onActivateTerminal={ignore}
        onOpenSshShell={ignore}
        onSelectSshShell={ignore}
        onRenameSshShell={ignore}
        onCloseTerminal={ignore}
        onTerminalStatus={ignore}
        onTerminalFontSizeChange={ignore}
        onOpenFiles={ignore}
        onTerminalControlUse={ignore}
        onTerminalHistoryEntry={ignore}
        onInteraction={ignore}
        onExit={onExit}
      />
    </View>
  );
}
