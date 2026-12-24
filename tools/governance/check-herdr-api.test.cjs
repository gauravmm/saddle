const assert = require('node:assert/strict');
const test = require('node:test');
const {check, typedRequests, validate, dispatchedRequests} = require('./check-herdr-api.cjs');
const {evaluate} = require('./check-e2e.cjs');
const policy = require('./herdr-api.json');
const flows = require('./e2e-flows.json');
const methods = require('../../rust/crates/herdr-protocol/schema/hc.openrpc.json').methods.map(m => m.name);
const calls = typedRequests();

test('both upstream snapshots and production requests match the protected inventory', () => {
  assert.equal(check(), flows);
  assert.throws(() => validate(policy, [...methods, 'workspace.archive'], calls, flows), /Unclassified/);
  assert.throws(() => validate(policy, methods.slice(1), calls, flows), /Stale/);
  const duplicate = structuredClone(policy);
  duplicate.exempt['terminal.kill'] = 'also exempt';
  assert.throws(() => validate(duplicate, methods, calls, flows), /duplicate/);
  const empty = structuredClone(policy);
  empty.exempt['file.write'] = ' ';
  assert.throws(() => validate(empty, methods, calls, flows), /reason/);
});

test('a generated binding or an exemption cannot take the place of a typed request', () => {
  const removed = new Set(calls);
  removed.delete('terminal.kill');
  assert.throws(() => validate(policy, methods, removed, flows), /terminal.kill/);
  assert.throws(() => validate(policy, methods, new Set([...calls, 'file.write']), flows), /file.write/);
});

test('closing a tab cannot stand in for closing its space, even with the same wire calls', () => {
  const flow = 'Close a space';
  const weaker = {...flows, [flow]: ['tap:Close space', 'see:Close space?']};
  assert.throws(() => validate(policy, methods, calls, weaker), /workspace.close/);
  const cases = new Map([['lifecycle', {rendered: [], trace: [...flows['Close a tab'], ...weaker[flow]]}]]);
  const required = {[flow]: flows[flow], 'Close a tab': flows['Close a tab']};
  assert.deepEqual(evaluate(cases, required, []).missing.map(gap => gap.flow), [flow]);
  cases.get('lifecycle').trace.push(...flows[flow]);
  assert.deepEqual(evaluate(cases, required, []).missing, []);
});

test('a pinned shell must route input and unpin in the same scenario', () => {
  const flow = 'Pin, open and unpin a shell pane';
  const steps = flows[flow];
  for (const [effect, operation] of [['verified:pane-pinned', /pane\.pin/], ['verified:pane-unpinned', /pane\.unpin/]]) {
    const weaker = {...flows, [flow]: steps.filter(step => step !== effect)};
    assert.throws(() => validate(policy, methods, calls, weaker), operation);
  }
  const trace = steps.filter(step => step !== 'verified:bytes:t1');
  const cases = new Map([['shortcut', {rendered: [], trace}], ['typing', {rendered: [], trace: ['verified:bytes:t1']}]]);
  assert.equal(evaluate(cases, {[flow]: steps}, []).missing[0].next, 'verified:bytes:t1');
});

test('only dispatch counts, including for channel tracking and the raw handshake', () => {
  const rust = `
    let ignored = Session::hello_request();
    Request::events_subscribe(params);
    // io.rpc(Request::terminal_get(params))
    /* io.rpc(Request::terminal_list(params)) */
    io.rpc(
        Request::terminal_read(params)
    ).await?;
  `;
  assert.deepEqual([...dispatchedRequests(rust)], ['terminal.read']);
  assert.deepEqual([...dispatchedRequests('core.write(Session::hello_request())')], ['hello']);
});
