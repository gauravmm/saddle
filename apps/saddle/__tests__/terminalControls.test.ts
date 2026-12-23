import {
  defaultTerminalControlOrder,
  incrementTerminalControlUsage,
  orderTerminalControls,
  parseTerminalControlUsage,
  swapTerminalArrowControls,
  terminalArrowControlCanSwap,
  terminalControlIsVisible,
} from '../src/lib/terminalControls';
import type { TerminalInputMode } from '../src/lib/terminalInputMode';

test('starts with common controls and keeps secondary navigation at the right end', () => {
  expect(defaultTerminalControlOrder.slice(0, 19)).toEqual([
    'ctrl', 'shift', 'esc', 'tab', 'backspace', 'ctrl-c-x2', 'shift-right', 'alt-m', 'paste', 'history',
    'chat', 'attach', 'files', 'github', 'links', 'up', 'left', 'right', 'down',
  ]);
  expect(defaultTerminalControlOrder.slice(-4)).toEqual(['page-down', 'alt', 'find', 'home']);
  expect(defaultTerminalControlOrder).not.toContain('ctrl-c');
  expect(defaultTerminalControlOrder).not.toContain('hyphen');
  expect(defaultTerminalControlOrder).not.toContain('shift-tab');
});

test('orders frequently used terminal controls first and keeps stable ties', () => {
  const order = orderTerminalControls({ paste: 8, home: 3, ctrl: 8 });

  expect(order.slice(0, 3))
    .toEqual(['ctrl', 'paste', 'home']);
  expect(order.indexOf('esc')).toBeLessThan(order.indexOf('tab'));
});

test.each([
  ['left', 'right'],
  ['right', 'left'],
  ['up', 'down'],
  ['down', 'up'],
] as const)('swaps %s and %s arrow control positions', (control, target) => {
  const order = orderTerminalControls({ left: 4, down: 3, right: 2, up: 1 });

  const swapped = swapTerminalArrowControls(order, control);
  expect(swapped.indexOf(control)).toBe(order.indexOf(target));
  expect(swapped.indexOf(target)).toBe(order.indexOf(control));
  expect(terminalArrowControlCanSwap(control)).toBe(true);
});

test('does not swap arrow controls from other buttons', () => {
  const order = orderTerminalControls({});

  expect(swapTerminalArrowControls(order, 'tab')).toBe(order);
  expect(terminalArrowControlCanSwap('tab')).toBe(false);
});

const visibleControls = (mode: TerminalInputMode, chatViewEnabled = false) => defaultTerminalControlOrder
  .filter(control => terminalControlIsVisible(control, mode, chatViewEnabled));

test('the terminal row is complete in keys and empty when hidden', () => {
  expect(visibleControls('keys')).toEqual(defaultTerminalControlOrder);
  expect(visibleControls('hidden')).toEqual([]);
});

test.each([false, true])('the composer keeps Escape and shared actions without a second attach button (chat=%s)', chatViewEnabled => {
  expect(visibleControls('compose', chatViewEnabled))
    .toEqual(['esc', 'paste', 'history', 'chat', 'files', 'github', 'links', 'find']);
});

test('chat keeps its shared actions while its composer is closed', () => {
  expect(visibleControls('hidden', true))
    .toEqual(['esc', 'paste', 'history', 'chat', 'attach', 'files', 'github', 'links', 'find']);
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
