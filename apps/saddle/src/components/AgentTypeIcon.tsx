import { LocalSvg } from 'react-native-svg/css';

import { bundledAsset } from '@/src/lib/bundledAsset';
import { useTheme } from '@/src/theme';

const CLAUDE_CODE_ICON = { light: bundledAsset(require('../../assets/agents/claude-code.svg')) };
const ANTIGRAVITY_ICON = { light: bundledAsset(require('../../assets/agents/antigravity.svg')) };
const OHMYPI_ICON = { light: bundledAsset(require('../../assets/agents/ohmypi.svg')) };

const AGENT_ICONS = new Map<string, { light: number; dark?: number }>([
  ['claude', CLAUDE_CODE_ICON],
  ['claude code', CLAUDE_CODE_ICON],
  ['claude-code', CLAUDE_CODE_ICON],
  ['codex', { light: bundledAsset(require('../../assets/agents/codex.svg')) }],
  ['opencode', {
    light: bundledAsset(require('../../assets/agents/opencode-light.svg')),
    dark: bundledAsset(require('../../assets/agents/opencode-dark.svg')),
  }],
  ['pi', { light: bundledAsset(require('../../assets/agents/pi.svg')) }],
  ['agy', ANTIGRAVITY_ICON],
  ['antigravity', ANTIGRAVITY_ICON],
  ['antigravity-cli', ANTIGRAVITY_ICON],
  ['antigravity_cli', ANTIGRAVITY_ICON],
  ['omp', OHMYPI_ICON],
  ['ohmypi', OHMYPI_ICON],
  ['oh-my-pi', OHMYPI_ICON],
  ['oh_my_pi', OHMYPI_ICON],
]);

export function AgentTypeIcon({ agent }: { agent: string }) {
  const { colors, isDark } = useTheme();
  const icon = AGENT_ICONS.get(agent.trim().toLowerCase());
  if (!icon) return null;

  return (
    <LocalSvg
      accessible={false}
      importantForAccessibility="no"
      asset={isDark ? icon.dark ?? icon.light : icon.light}
      color={colors.textTertiary}
      width={14}
      height={14}
      style={{ flexShrink: 0 }}
    />
  );
}
