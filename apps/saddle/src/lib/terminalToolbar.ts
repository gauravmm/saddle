import { agentKinds } from './agentKinds';
import { agentShortcuts, hiddenModeKeys, orderTerminalControls, type TerminalControlUsage } from './terminalControls';
import type { TerminalInputMode } from './terminalInputMode';

export type ToolbarModifier = 'ctrl' | 'alt' | 'shift';
export interface ToolbarItem {
  id: string;
  key: string;
  mods: ToolbarModifier[];
  pins: string[];
}
export interface ToolbarLayout {
  full: ToolbarItem[];
  hidden: ToolbarItem[];
  tools: ToolbarItem[];
}

const base = orderTerminalControls({});
export const toolbarKeys: string[] = [
  ...base.keys.filter(key => !agentShortcuts[key]),
  'delete', 'space', ...Array.from('abcdefghijklmnopqrstuvwxyz0123456789.:-_'), 'divider',
];
export const toolbarTools: string[] = ['divider', ...base.features];
const modifiers: ToolbarModifier[] = ['ctrl', 'shift', 'alt'];
const agents: string[] = [...agentKinds, 'shell'];

export function toolbarCanModify(key: string): boolean {
  return toolbarKeys.includes(key) && !['divider', 'ctrl-c-x2', ...modifiers].includes(key);
}

function item(section: string, key: string): ToolbarItem {
  return { id: section + '-' + key, key, mods: [], pins: [] };
}

export function defaultToolbar(usage?: TerminalControlUsage): ToolbarLayout {
  const order = usage ? orderTerminalControls(usage) : base;
  return {
    full: order.keys.map(key => {
      const entry = item('full', key);
      const shortcut = agentShortcuts[key];
      if (!shortcut) return entry;
      return { ...entry, key: shortcut.key, mods: [shortcut.modifier], pins: [shortcut.agent] };
    }),
    hidden: hiddenModeKeys.map(key => item('hidden', key)),
    tools: ['divider', ...order.features].map(key => item('tools', key)),
  };
}

export function visibleToolbar(
  layout: ToolbarLayout,
  mode: TerminalInputMode,
  agent?: string | null,
): ToolbarItem[] {
  const keys = mode === 'compose' ? [item('compose', 'esc')]
    : mode === 'hidden' ? layout.hidden : layout.full;
  return [...keys, ...layout.tools].filter(({ key, pins }) =>
    (mode !== 'compose' || key !== 'attach') && (!pins.length || pins.includes(agent || 'shell')));
}

const labels: Record<string, string> = {
  up: '↑', left: '←', right: '→', down: '↓', 'page-up': 'PgUp', 'page-down': 'PgDn',
  slash: '/', pipe: '|', tilde: '~', 'ctrl-c-x2': 'Ctrl+c ×2', github: 'GitHub',
};

export function toolbarLabel({ key, mods }: Pick<ToolbarItem, 'key' | 'mods'>): string {
  return [...mods, key].map(name =>
    labels[name] ?? (name.length === 1 ? name : name.charAt(0).toUpperCase() + name.slice(1)),
  ).join('+');
}

function validSelection<T extends string>(value: unknown, choices: T[]): value is T[] {
  return Array.isArray(value) && value.every((entry: unknown) => choices.some(choice => choice === entry))
    && new Set(value).size === value.length;
}

export function parseToolbar(value: unknown): ToolbarLayout | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const layout: ToolbarLayout = { full: [], hidden: [], tools: [] };
  const ids = new Set([item('compose', 'esc').id]);
  for (const section of ['full', 'hidden', 'tools'] as const) {
    const items = (value as Partial<ToolbarLayout>)[section];
    if (!Array.isArray(items)) return undefined;
    const allowed = section === 'tools' ? toolbarTools : toolbarKeys;
    for (const entry of items) {
      if (!entry || typeof entry !== 'object') return undefined;
      const { id, key, mods, pins } = entry;
      if (typeof id !== 'string' || !id || ids.has(id) || !allowed.includes(key)
        || !validSelection(mods, modifiers) || (mods.length && !toolbarCanModify(key))
        || !validSelection(pins, agents)) return undefined;
      ids.add(id);
      layout[section].push({ id, key, mods, pins });
    }
  }
  return layout;
}
