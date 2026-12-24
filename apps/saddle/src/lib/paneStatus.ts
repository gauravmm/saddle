import type { TerminalSession } from '../terminalSessions';
import type { AgentStatus, PaneInfo } from '../types';

// A Codex approval can arrive while the host still reports "working".
// Only reconcile displayed status and counts. Never trigger an alert or mark a turn seen from OSC text.
export function paneDisplayStatus(pane: Pick<PaneInfo, 'agent' | 'agent_status' | 'terminal_title'>): AgentStatus {
  const status = pane.agent_status;
  if (pane.agent !== 'codex' || (status !== 'working' && status !== 'unknown')) return status;
  const title = pane.terminal_title?.trim() ?? '';
  if (/^(?:● )?\[ [!.] \] Action Required(?: \| |$)/u.test(title)) return 'blocked';
  if (status === 'unknown' && /^(?:● )?[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏](?: |$)/u.test(title)) return 'working';
  return status;
}

export function activePaneForTerminal(
  panes: readonly PaneInfo[],
  sessions: readonly TerminalSession[],
  activeTerminalId: string | null,
): PaneInfo | undefined {
  const active = sessions.find(
    session => session.terminalId === activeTerminalId,
  );
  if (!active) return undefined;
  return panes.find(pane => pane.pane_id === active.paneId && pane.terminal_id === active.terminalId)
    ?? panes.find(pane => pane.terminal_id === active.terminalId);
}
