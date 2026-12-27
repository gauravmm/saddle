import type { RuntimeAgentKind } from 'react-native-saddle-ssh';

export const agentNames = {
  codex: 'Codex',
  claude: 'Claude Code',
  opencode: 'OpenCode',
  pi: 'Pi',
  agy: 'Antigravity',
} satisfies Record<RuntimeAgentKind, string>;

export const agentKinds = Object.keys(agentNames) as RuntimeAgentKind[];
