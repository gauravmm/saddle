import type { AgentInfo, AgentStatus } from '../types';
import { appStorage } from './appStorage';
import { reportBackgroundFailure } from './backgroundOperations';

const STORAGE_KEY = 'whip.alert-history.v1';
const MAX_RECORDS = 256;

interface Handled {
  status: 'blocked' | 'done';
  turn: string;
}

function validRecord(value: unknown): value is [string, Handled] {
  if (!Array.isArray(value) || value.length !== 2 || typeof value[0] !== 'string') return false;
  const record = value[1] as Partial<Handled> | null;
  return typeof record?.turn === 'string' &&
    (record.status === 'blocked' || record.status === 'done');
}

/** Only a freshly verified Core lifetime may look up a decision. A record
 * means handled (including an OS dismissal), never that the user read Done.
 * Only Core's own seen label can change that. */
export class TerminalAlertHistory {
  private handled = new Map<string, Handled>();
  private observed = new Map<string, { source: string; status: AgentStatus; turn: string; edge: boolean }>();

  async load(): Promise<void> {
    const raw = await appStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const records: unknown = JSON.parse(raw);
    if (Array.isArray(records)) this.handled = new Map(records.filter(validRecord).slice(-MAX_RECORDS));
  }

  private save(key: string, record?: Handled) {
    const removed = this.handled.delete(key);
    if (record) {
      this.handled.set(key, record);
      if (this.handled.size > MAX_RECORDS) this.handled.delete(this.handled.keys().next().value!);
    } else if (!removed) return;
    // Session-only fallback IDs have no verified lifetime across restarts.
    if (key.startsWith('session:')) return;
    const durable = [...this.handled].filter(([id]) => !id.startsWith('session:'));
    reportBackgroundFailure(
      appStorage.setItem(STORAGE_KEY, JSON.stringify(durable)),
      'terminal-alert-history-save',
    );
  }

  async trackSchedule(key: string, operation: Promise<void>): Promise<void> {
    const decision = this.handled.get(key);
    try {
      await operation;
    } catch (error) {
      // Retry on the next route or restart. Keep the in-memory observation so
      // a failing platform cannot cause a retry on every unrelated UI update.
      if (decision && this.handled.get(key) === decision) this.save(key);
      throw error;
    }
  }

  // Host revisions and gateway clocks cannot order observations across paths.
  // A different path showing "working" may simply be behind the last prompt.
  observe(key: string, source: string, agent: AgentInfo, edge: boolean): boolean {
    const status = agent.agent_status;
    const turn = agent.state_labels?.['hc.turn'] ?? '';
    const previous = this.observed.get(key);
    // A peer's callback may project the owner's new status before the owner's
    // edge arrives. A quiet snapshot cannot consume that completion event.
    if (previous?.source === source && previous.status === status && previous.turn === turn &&
        (!edge || previous.edge || status === 'blocked')) return false;
    this.observed.set(key, { source, status, turn, edge });
    const sameSource = previous?.source === source;
    if (status !== 'blocked' && status !== 'done') {
      if (sameSource && status === 'working') this.save(key);
      return edge;
    }
    const handled = this.handled.get(key);
    const nextTurn = handled && /^\d+$/.test(handled.turn) && /^\d+$/.test(turn) &&
      BigInt(turn) > BigInt(handled.turn);
    if (handled?.status === status && !nextTurn && !(sameSource && edge && previous.status !== status)) return false;
    // Ambiguous/historical Done only changes the feed. An unhandled request
    // for help must surface even when a route change delivered no status edge.
    if (status === 'done' && (!edge || (previous && !sameSource))) return false;
    this.save(key, { status, turn });
    return true;
  }
}
