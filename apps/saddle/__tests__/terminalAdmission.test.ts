import type { AppCoreProjection, AppTerminalRoute } from 'react-native-saddle-ssh';
import { admitPane, ForegroundOpen } from '../src/lib/terminalAdmission';
import { resolveAgentNotificationTarget, routeAgentNotification } from '../src/lib/notificationNavigation';
import type { PaneInfo } from '../src/types';

const direct = { hostId: 'b', paneId: 't1', logicalId: 'b:1:created' };
const via = { hostId: 'a', paneId: 'lab/t1', logicalId: direct.logicalId };

test('a pending open wakes on a route event without waiting on the broken connection', async () => {
  const lifecycle = new ForegroundOpen();
  let selected = direct;
  let finish!: () => void;
  const hung = new Promise<void>(resolve => { finish = resolve; });
  const prepare = jest.fn(async (target: typeof direct, signal: AbortSignal) => {
    if (target === direct) await hung;
    return signal.aborted;
  });
  const commit = jest.fn();
  const pending = lifecycle.run(() => selected, prepare, commit);
  lifecycle.changed();
  selected = via;
  lifecycle.changed();
  await pending;
  finish();
  await hung;
  expect(prepare).toHaveBeenCalledTimes(2);
  expect(prepare.mock.calls[0][1].aborted).toBe(true);
  expect(commit).toHaveBeenCalledTimes(1);
  expect(commit).toHaveBeenCalledWith(via, false);
});

test('superseded and timed-out intents cannot publish a renderer', async () => {
  jest.useFakeTimers();
  try {
    const lifecycle = new ForegroundOpen();
    const commit = jest.fn();
    const open = () => lifecycle.run(() => direct, () => new Promise(() => {}), commit);
    const old = open();
    const replacement = open();
    await expect(old).rejects.toThrow('superseded');
    jest.advanceTimersByTime(15_000);
    await expect(replacement).rejects.toThrow('Timed out');
    expect(commit).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

function fixture() {
  const make = (hostId: string, id: string, route: AppTerminalRoute) => ({
    id: hostId, hostId,
    terminalRoutes: { [id]: route },
    terminalRail: { terminals: [{ paneId: id, terminalId: id }] },
    hostState: { snapshot: { panes: [{ pane_id: id, terminal_id: id }] } },
  });
  const bound = { logicalId: direct.logicalId, ticket: 'a1', selected: true, eligible: true, forwarded: true, attached: true };
  return {
    revision: 7,
    sessions: [
      make('b', 't1', { ...bound, ticket: 'b1', selected: false, attached: false, forwarded: false }),
      make('a', 'lab/t1', bound),
    ],
  } as unknown as AppCoreProjection;
}

test('direct recovery reuses the healthy attachment for both a row and an alert, and rejects a recycled address', () => {
  const view = fixture();
  const claim = jest.fn(() => true);
  const handoff = jest.fn();
  const row = { pane_id: 't1', terminal_id: 't1' } as PaneInfo;
  expect(admitPane(view, 'b', row, claim, handoff)?.sessionId).toBe('a');
  expect(claim).toHaveBeenCalledWith('a', 'lab/t1', 'a1');
  expect(handoff).not.toHaveBeenCalled();
  const alert = { ...direct, notificationId: 'prompt' };
  expect(routeAgentNotification(view, alert)).toMatchObject(via);
  expect(resolveAgentNotificationTarget(view, { hostId: 'a', paneId: 'lab/t1' })).toBeNull();
  expect(resolveAgentNotificationTarget(view, { ...via, logicalId: 'retired' })).toBeNull();
});

test('a rejected handoff keeps the original draft and never attempts a second path', () => {
  const view = fixture();
  view.sessions[1].terminalRoutes!['lab/t1'].eligible = false;
  view.sessions[1].terminalRoutes!['lab/t1'].selected = false;
  view.sessions[0].terminalRoutes!.t1.selected = true;
  const claim = jest.fn(() => false);
  const undo = jest.fn();
  const handoff = jest.fn(() => undo);
  const row = { pane_id: 't1', terminal_id: 't1' } as PaneInfo;
  expect(admitPane(view, 'b', row, claim, handoff)).toBeUndefined();
  expect(handoff).toHaveBeenCalledWith('a', 'lab/t1', direct.logicalId);
  expect(undo).toHaveBeenCalledTimes(1);
  expect(claim).toHaveBeenCalledTimes(1);
});
