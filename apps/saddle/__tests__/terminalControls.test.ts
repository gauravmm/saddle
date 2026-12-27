import {
  incrementTerminalControlUsage,
  orderTerminalControls,
  parseTerminalControlUsage,
  swapTerminalArrowControls,
  terminalArrowControlCanSwap,
  visibleTerminalControls,
} from '../src/lib/terminalControls';

test('usage promotes controls only inside their group and preserves tied order', () => {
  const order = orderTerminalControls({ find: 12, home: 9, enter: 3 });
  const { keys, features } = visibleTerminalControls(order, 'keys');
  expect(keys.slice(0, 4)).toEqual(['enter', 'esc', 'tab', 'backspace']);
  expect(keys).not.toContain('shift-left');
  expect(keys).not.toContain('alt-m');
  expect(features[0]).toBe('find');
  expect(visibleTerminalControls(order, 'hidden', 'agy')).toEqual({
    keys: ['esc', 'up', 'down', 'enter', 'page-up', 'page-down'],
    features,
  });
});

test.each([
  ['left', 'right'],
  ['right', 'left'],
  ['up', 'down'],
  ['down', 'up'],
] as const)('swaps %s and %s arrow control positions', (control, target) => {
  const order = orderTerminalControls({ left: 4, down: 3, right: 2, up: 1 }).keys;

  const swapped = swapTerminalArrowControls(order, control);
  expect(swapped.indexOf(control)).toBe(order.indexOf(target));
  expect(swapped.indexOf(target)).toBe(order.indexOf(control));
  expect(terminalArrowControlCanSwap(control)).toBe(true);
});

test('does not swap arrow controls from other buttons', () => {
  const order = orderTerminalControls({}).keys;

  expect(swapTerminalArrowControls(order, 'tab')).toBe(order);
  expect(terminalArrowControlCanSwap('tab')).toBe(false);
});

test('the composer keeps Escape and shared actions without a second attach button', () => {
  expect(visibleTerminalControls(orderTerminalControls({}), 'compose', 'codex')).toEqual({
    keys: ['esc'],
    features: ['paste', 'history', 'files', 'github', 'links', 'find'],
  });
});

test('usage saved for the old mode buttons is dropped', () => {
  expect(parseTerminalControlUsage({ keyboard: 9, compose: 4, tab: 2 })).toEqual({ tab: 2 });
});

test('increments one persisted control without losing other usage', () => {
  expect(incrementTerminalControlUsage({ ctrl: 2 }, 'paste')).toEqual({ ctrl: 2, paste: 1 });
});

test('accepts only known positive finite usage counters', () => {
  expect(parseTerminalControlUsage({ ctrl: 2.4, home: Infinity, unknown: 10, tab: 0 }))
    .toEqual({ ctrl: 2 });
});
