import {
  INITIAL_TERMINAL_INPUT,
  parseTerminalInputState,
  presentedTerminalInputMode,
  reduceTerminalInput,
  TerminalInputModeStore,
  type TerminalInputEvent,
  type TerminalInputState,
} from '../src/lib/terminalInputMode';

const states = {
  'hidden/keys': { mode: 'hidden', lastOpenMode: 'keys' },
  'hidden/compose': { mode: 'hidden', lastOpenMode: 'compose' },
  keys: { mode: 'keys', lastOpenMode: 'keys' },
  compose: { mode: 'compose', lastOpenMode: 'compose' },
} as const satisfies Record<string, TerminalInputState>;
type StateName = keyof typeof states;
type Row = Record<TerminalInputEvent, StateName>;

// Every reachable state against every event. The types make a missing pair a
// compile error, so adding a state or an event forces a decision here.
const phone: Record<StateName, Row> = {
  'hidden/keys': { show: 'keys', switch: 'hidden/keys', hide: 'hidden/keys', back: 'hidden/keys', compose: 'compose' },
  'hidden/compose': { show: 'compose', switch: 'hidden/compose', hide: 'hidden/compose', back: 'hidden/compose', compose: 'compose' },
  keys: { show: 'keys', switch: 'compose', hide: 'hidden/keys', back: 'hidden/keys', compose: 'compose' },
  compose: { show: 'compose', switch: 'keys', hide: 'hidden/compose', back: 'hidden/compose', compose: 'compose' },
};
// Pinned, a stored `hidden` is shown as keys and comes back when the glasses go.
const pinned: Record<StateName, Row> = {
  'hidden/keys': { show: 'hidden/keys', switch: 'compose', hide: 'hidden/keys', back: 'hidden/keys', compose: 'compose' },
  'hidden/compose': { show: 'hidden/compose', switch: 'compose', hide: 'hidden/compose', back: 'hidden/compose', compose: 'compose' },
  keys: { show: 'keys', switch: 'compose', hide: 'keys', back: 'keys', compose: 'compose' },
  compose: { show: 'compose', switch: 'keys', hide: 'compose', back: 'compose', compose: 'compose' },
};

const pairs = ([[false, phone], [true, pinned]] as const).flatMap(([isPinned, table]) =>
  (Object.keys(table) as StateName[]).flatMap(from =>
    (Object.keys(table[from]) as TerminalInputEvent[]).map(event => ({ isPinned, from, event, to: table[from][event] }))));

test.each(pairs)('pinned=$isPinned: $from + $event -> $to', ({ isPinned, from, event, to }) => {
  const next = reduceTerminalInput(states[from], event, isPinned);
  expect(next).toEqual(states[to]);
  // An ignored event must not look like a change to subscribers.
  if (from === to) expect(next).toBe(states[from]);
  if (isPinned) expect(presentedTerminalInputMode(next, true)).not.toBe('hidden');
});

test('pinning presents hidden as keys and changes nothing else', () => {
  expect(presentedTerminalInputMode(states['hidden/compose'], true)).toBe('keys');
  expect(presentedTerminalInputMode(states['hidden/compose'], false)).toBe('hidden');
  expect(presentedTerminalInputMode(states.compose, true)).toBe('compose');
  expect(presentedTerminalInputMode(states.keys, false)).toBe('keys');
});

test('a restored state applies only until the user acts, even when the action changed nothing', () => {
  const restored = new TerminalInputModeStore();
  const listener = jest.fn();
  restored.subscribe(listener);
  expect(restored.snapshot()).toEqual(INITIAL_TERMINAL_INPUT);
  restored.restore(states.compose);
  restored.restore({ ...states.compose });
  expect(restored.snapshot()).toEqual(states.compose);
  expect(listener).toHaveBeenCalledTimes(1);

  const acted = new TerminalInputModeStore();
  acted.dispatch('show');
  acted.dispatch('hide');
  acted.restore(states.compose);
  expect(acted.snapshot()).toEqual(states['hidden/keys']);

  const ignored = new TerminalInputModeStore();
  ignored.dispatch('hide');
  ignored.restore(states.compose);
  expect(ignored.snapshot()).toEqual(states['hidden/keys']);
});

test.each(Object.values(states))('parses its own state %p', state => {
  expect(parseTerminalInputState(JSON.parse(JSON.stringify(state)))).toEqual(state);
});

test.each([null, 'keys', [], {}, { mode: 'keys' }, { mode: 'hidden', lastOpenMode: 'hidden' },
  { mode: 'keys', lastOpenMode: 'compose' }, { mode: 'other', lastOpenMode: 'keys' }])('rejects %p', value => {
  expect(parseTerminalInputState(value)).toBeNull();
});
