import type { AppCoreProjection, AppSessionProjection, AppTerminalRoute } from 'react-native-saddle-ssh';
import type { PaneInfo } from '../types';

export interface TerminalAddress {
  hostId: string;
  paneId: string;
  logicalId?: string;
}

interface Route {
  session: AppSessionProjection;
  paneId: string;
  evidence: AppTerminalRoute;
}

/** Rust ranks routes. Only the layout location varies for a terminal embedded twice. */
export function terminalRoute(
  view: Pick<AppCoreProjection, 'sessions'>, logicalId: string, preferredPane: string,
): Route | undefined {
  let selected: Route | undefined;
  for (const session of view.sessions) {
    for (const [paneId, evidence] of Object.entries(session.terminalRoutes ?? {})) {
      if (evidence.logicalId !== logicalId || !evidence.eligible || !evidence.selected) continue;
      selected = { session, paneId, evidence };
      if (paneId === preferredPane) return selected;
    }
  }
  return selected;
}

export function admitPane(
  view: AppCoreProjection, sessionId: string, pane: PaneInfo,
  claim: (sessionId: string, paneId: string, ticket: string) => boolean,
  prepareHandoff: (sessionId: string, terminalId: string, logicalId: string) => () => void,
) {
  const source = view.sessions.find(session => session.id === sessionId);
  if (!source) return;
  const evidence = source.terminalRoutes?.[pane.pane_id];
  if (!evidence) {
    // Legacy sessions and never-connected cached panes are profile-local.
    if (source.terminalRoutes || source.paneRoutes?.[pane.pane_id]?.selected === false) return;
    return { sessionId, pane };
  }
  const origin = source.hostState?.snapshot?.panes.find(item => item.pane_id === pane.pane_id);
  if (origin?.terminal_id !== pane.terminal_id) return;
  const route = terminalRoute(view, evidence.logicalId, pane.pane_id);
  if (!route) return;
  const target = route.session.hostState?.snapshot?.panes.find(item => item.pane_id === route.paneId);
  if (!target) return;
  let undo: (() => void) | undefined;
  for (const session of view.sessions) {
    const old = session.terminalRail.terminals.find(entry => {
      const prior = session.terminalRoutes?.[entry.paneId];
      return prior?.attached && !prior.eligible && prior.logicalId === evidence.logicalId;
    });
    if (old) {
      undo = prepareHandoff(session.id, old.terminalId, evidence.logicalId);
      break;
    }
  }
  let admitted = false;
  try {
    admitted = claim(route.session.id, route.paneId, route.evidence.ticket);
    if (admitted) return { sessionId: route.session.id, pane: target };
  } finally {
    if (!admitted) undo?.();
  }
}

/**
 * One pending presentation. Replacing a route cancels only that wait, never a
 * shared connection. A ready result can commit once, on the same JS turn as
 * native admission. No renderer, focus or write is started during preparation.
 */
export class ForegroundOpen {
  private wake?: () => void;
  private stop?: () => void;

  changed() { this.wake?.(); }
  cancel() { this.stop?.(); }

  run<T extends TerminalAddress, P>(
    resolve: () => T,
    prepare: (target: T, signal: AbortSignal) => Promise<P>,
    commit: (target: T, prepared: P) => void,
    budgetMs = 15_000,
  ): Promise<void> {
    this.cancel();
    return new Promise((complete, reject) => {
      let current: { target: T; controller: AbortController } | undefined;
      const finish = (error?: unknown) => {
        if (this.stop !== cancel) return;
        clearTimeout(timer);
        this.wake = this.stop = undefined;
        current?.controller.abort();
        if (error !== undefined) reject(error instanceof Error ? error : new Error('Terminal open failed'));
        else complete();
      };
      const cancel = () => finish(new Error('Terminal open superseded'));
      const timer = setTimeout(() => finish(new Error('Timed out opening this terminal')), budgetMs);
      this.stop = cancel;
      const update = () => {
        if (this.stop !== cancel) return;
        try {
          const target = resolve();
          const previous = current?.target;
          if (previous && target.hostId === previous.hostId && target.paneId === previous.paneId &&
            target.logicalId === previous.logicalId) return;
          current?.controller.abort();
          const controller = new AbortController();
          current = { target, controller };
          const settle = (result: { value: P } | { error: unknown }) => {
            if (controller.signal.aborted) return;
            update();
            if (controller.signal.aborted) return;
            try {
              if ('error' in result) throw result.error;
              commit(target, result.value);
              finish();
            } catch (error) { finish(error); }
          };
          void prepare(target, controller.signal).then(value => settle({ value }), error => settle({ error }));
        } catch (error) { finish(error); }
      };
      this.wake = update;
      update();
    });
  }
}
