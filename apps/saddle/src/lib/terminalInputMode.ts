/**
 * What the user asked the terminal's input area to be. App-wide: drafts belong
 * to a terminal, this does not. Nothing here knows whether a keyboard is on
 * screen, and nothing that observes one may dispatch an event.
 */
export type TerminalInputMode = 'hidden' | 'keys' | 'compose';
export type OpenTerminalInputMode = Exclude<TerminalInputMode, 'hidden'>;

export interface TerminalInputState {
  readonly mode: TerminalInputMode;
  /** What the show button opens. */
  readonly lastOpenMode: OpenTerminalInputMode;
}

/** Every event is something the user did. `compose` is text sent to the composer. */
export type TerminalInputEvent = 'show' | 'switch' | 'hide' | 'back' | 'compose';

export const INITIAL_TERMINAL_INPUT: TerminalInputState = { mode: 'hidden', lastOpenMode: 'keys' };

/** An XR shell pins the keyboard on, so `hidden` is presented as `keys` while it lasts. */
export function presentedTerminalInputMode(state: TerminalInputState, pinned: boolean): TerminalInputMode {
  return pinned && state.mode === 'hidden' ? 'keys' : state.mode;
}

function open(state: TerminalInputState, mode: OpenTerminalInputMode): TerminalInputState {
  return state.mode === mode && state.lastOpenMode === mode ? state : { mode, lastOpenMode: mode };
}

export function reduceTerminalInput(
  state: TerminalInputState,
  event: TerminalInputEvent,
  pinned = false,
): TerminalInputState {
  const mode = presentedTerminalInputMode(state, pinned);
  switch (event) {
    case 'show':
      return mode === 'hidden' ? open(state, state.lastOpenMode) : state;
    case 'switch':
      if (mode === 'hidden') return state;
      return open(state, mode === 'keys' ? 'compose' : 'keys');
    case 'compose':
      return open(state, 'compose');
    case 'hide':
    case 'back':
      return pinned || mode === 'hidden' ? state : { ...state, mode: 'hidden' };
  }
}

export function parseTerminalInputState(value: unknown): TerminalInputState | null {
  if (!value || typeof value !== 'object') return null;
  const { mode, lastOpenMode } = value as Partial<Record<keyof TerminalInputState, unknown>>;
  if (lastOpenMode !== 'keys' && lastOpenMode !== 'compose') return null;
  if (mode === 'hidden') return { mode, lastOpenMode };
  return mode === lastOpenMode ? { mode: lastOpenMode, lastOpenMode } : null;
}

/** The only copy of the mode. */
export class TerminalInputModeStore {
  private state = INITIAL_TERMINAL_INPUT;
  private userActed = false;
  private readonly listeners = new Set<() => void>();

  snapshot = (): TerminalInputState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  dispatch(event: TerminalInputEvent, pinned = false): void {
    this.userActed = true;
    this.publish(reduceTerminalInput(this.state, event, pinned));
  }

  /** Disk loses to anything the user did while it was being read. */
  restore(state: TerminalInputState): void {
    if (!this.userActed) this.publish(state);
  }

  private publish(state: TerminalInputState): void {
    if (state.mode === this.state.mode && state.lastOpenMode === this.state.lastOpenMode) return;
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
