import type { HostRuntimeConnection, RuntimeAgentKind } from 'react-native-saddle-ssh';
import { appStorage } from './appStorage';
import { reportBackgroundFailure } from './backgroundOperations';

export type LauncherRemote = Pick<HostRuntimeConnection, 'execute' | 'listDirectory'>;
export type LauncherChoice = RuntimeAgentKind | 'shell';

export const agentNames = {
  codex: 'Codex',
  claude: 'Claude Code',
  opencode: 'OpenCode',
  pi: 'Pi',
  agy: 'Antigravity',
} satisfies Record<RuntimeAgentKind, string>;

export const agentKinds = Object.keys(agentNames) as RuntimeAgentKind[];
const WEEK = 7 * 24 * 60 * 60 * 1000;
const prefix = 'whip.launcher.v1.';

// Only constant executable names reach the SSH shell. Never run an agent to
// probe it, or treat a missing login shell or a truncated reply as a miss.
const probe = `sh -lc 'for tool in ${agentKinds.join(' ')}; do
  if command -v "$tool" >/dev/null 2>&1; then echo "saddle-agent:$tool"; fi
done
echo saddle-probe-complete'`;

export async function detectAgents(remote: LauncherRemote) {
  const lines = new Set((await remote.execute(probe)).split(/\r?\n/));
  if (!lines.has('saddle-probe-complete')) throw new Error('Incomplete agent check');
  return agentKinds.filter(kind => lines.has('saddle-agent:' + kind));
}

export function launcherCache(host: string) {
  const choiceKey = prefix + 'choice.' + host;
  const detectedKey = prefix + 'agents.' + host;
  return {
    async read() {
      const [[, value], [, raw]] = await appStorage.multiGet([choiceKey, detectedKey]);
      const choice: LauncherChoice | undefined = value === 'shell' ? 'shell' : agentKinds.find(kind => kind === value);
      const saved = raw ? JSON.parse(raw) as { time: number; agents: unknown[] } : null;
      const age = Date.now() - (saved?.time ?? 0);
      const detected = saved && Array.isArray(saved.agents) && age >= 0 && age < WEEK
        ? agentKinds.filter(kind => saved.agents.includes(kind))
        : undefined;
      return { choice, detected };
    },
    select(choice: LauncherChoice) {
      reportBackgroundFailure(appStorage.setItem(choiceKey, choice), 'launcher-choice');
    },
    save(agents: RuntimeAgentKind[]) {
      reportBackgroundFailure(appStorage.setItem(detectedKey, JSON.stringify({ agents, time: Date.now() })), 'launcher-agents');
    },
  };
}
