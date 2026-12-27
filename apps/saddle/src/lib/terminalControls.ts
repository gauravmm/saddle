import type { TerminalInputMode } from './terminalInputMode';
import { APP_GLASS_FLOATING_CONTROL_CLASS } from './appGlass';

const keyGroups = [
  ['esc', 'tab', 'backspace', 'enter'],
  ['ctrl', 'shift', 'alt'],
  ['ctrl-c-x2', 'shift-left', 'alt-m'],
  ['up', 'left', 'right', 'down'],
  ['home', 'end', 'page-up', 'page-down'],
  ['slash', 'pipe', 'tilde'],
] as const;
const featureControls = ['paste', 'history', 'attach', 'files', 'github', 'links', 'find'] as const;

export type TerminalControlId = typeof keyGroups[number][number] | typeof featureControls[number];
export type TerminalControlUsage = Partial<Record<TerminalControlId, number>>;

export const TERMINAL_CONTROL_HIT_SLOP = { top: 4, bottom: 4 } as const;
export const TERMINAL_ICON_CONTROL_CLASS =
  `h-9 min-h-0 w-11 items-center justify-center rounded-sm border border-border p-0 ${APP_GLASS_FLOATING_CONTROL_CLASS}`;
export const TERMINAL_TEXT_CONTROL_CLASS =
  `h-9 min-h-0 min-w-11 items-center justify-center rounded-sm border border-border px-2.5 py-0 ${APP_GLASS_FLOATING_CONTROL_CLASS}`;

const terminalControlIds = new Set<string>([...keyGroups.flat(), ...featureControls]);
export const hiddenModeKeys: readonly TerminalControlId[] = ['esc', 'up', 'down', 'enter', 'page-up', 'page-down'];
interface AgentShortcut {
  agent: string;
  modifier: 'shift' | 'alt';
  key: string;
}
export const agentShortcuts: Partial<Record<TerminalControlId, AgentShortcut>> = {
  'shift-left': { agent: 'codex', modifier: 'shift', key: 'left' },
  'alt-m': { agent: 'agy', modifier: 'alt', key: 'm' },
};
const terminalControlSwapTargets: Partial<
  Record<TerminalControlId, TerminalControlId>
> = {
  left: 'right',
  right: 'left',
  up: 'down',
  down: 'up',
};
const MAX_USAGE_COUNT = 1_000_000;

export function isTerminalControlId(key: string): key is TerminalControlId {
  return terminalControlIds.has(key);
}

export function orderTerminalControls(usage: TerminalControlUsage) {
  const byUsage = (group: readonly TerminalControlId[]) =>
    [...group].sort((left, right) => (usage[right] ?? 0) - (usage[left] ?? 0));
  return { keys: keyGroups.flatMap(byUsage), features: byUsage(featureControls) };
}

export function visibleTerminalControls(
  order: ReturnType<typeof orderTerminalControls>,
  mode: TerminalInputMode,
  agent?: string | null,
) {
  if (mode === 'hidden') return { keys: hiddenModeKeys, features: order.features };
  if (mode === 'compose') {
    // The composer has its own attachment button.
    return { keys: ['esc'] as const, features: order.features.filter(id => id !== 'attach') };
  }
  return {
    keys: order.keys.filter(id => !agentShortcuts[id] || agentShortcuts[id].agent === agent),
    features: order.features,
  };
}

export function swapTerminalArrowControls(
  order: TerminalControlId[],
  control: TerminalControlId,
): TerminalControlId[] {
  const target = terminalControlSwapTargets[control];
  if (!target) return order;
  const controlIndex = order.indexOf(control);
  const targetIndex = order.indexOf(target);
  if (controlIndex < 0 || targetIndex < 0) return order;
  const swapped = [...order];
  swapped[controlIndex] = target;
  swapped[targetIndex] = control;
  return swapped;
}

export function terminalArrowControlCanSwap(
  control: TerminalControlId,
): boolean {
  return Boolean(terminalControlSwapTargets[control]);
}

export function incrementTerminalControlUsage(
  usage: TerminalControlUsage,
  control: TerminalControlId,
): TerminalControlUsage {
  return {
    ...usage,
    [control]: Math.min(MAX_USAGE_COUNT, (usage[control] || 0) + 1),
  };
}

export function parseTerminalControlUsage(value: unknown): TerminalControlUsage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const usage: TerminalControlUsage = {};
  for (const [control, count] of Object.entries(value)) {
    if (!isTerminalControlId(control) || typeof count !== 'number' || !Number.isFinite(count) || count <= 0) continue;
    usage[control] = Math.min(MAX_USAGE_COUNT, Math.round(count));
  }
  return usage;
}
