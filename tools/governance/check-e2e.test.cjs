const assert = require('node:assert/strict');
const {mkdirSync, mkdtempSync, rmSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {dirname, join, resolve} = require('node:path');
const {test} = require('node:test');
const {runInNewContext} = require('node:vm');
const {transformSync} = require('@babel/core');
const {appInputs, digest, evaluate, harnessInputs, loadRun} = require('./check-e2e.cjs');
const inventory = require('./e2e-flows.json');

const cases = (...traces) => new Map(traces.map((trace, i) => ['case' + i, {trace, rendered: []}]));
const flows = {connect: ['tap:add', 'see:feed'], reopen: ['tap:row', 'see:terminal']};

test('one journey can cover multiple flows and show which have alternate coverage', () => {
  const result = evaluate(cases(['tap:add', 'back', 'see:feed', 'tap:row', 'see:terminal'], flows.connect), flows, []);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.scenarios.case0, {covered: ['connect', 'reopen'], exclusive: ['reopen']});
  assert.deepEqual(result.scenarios.case1.exclusive, []);
});

test('no credit for reversed, split, or missing repeated actions', () => {
  const split = cases(['tap:add', 'see:terminal', 'tap:row'], ['see:feed']);
  const result = evaluate(split, flows, []);
  assert.deepEqual(result.missing.map(gap => gap.next), ['see:feed', 'see:terminal']);
  const twice = {cycle: ['tap:key', 'tap:key', 'mode:hidden']};
  assert.equal(evaluate(cases(['tap:key', 'mode:hidden']), twice, []).missing.length, 1);
  for (const invalid of [{}, {actionOnly: ['tap:add']}, {visibleOnly: ['see:feed']}]) {
    assert.throws(() => evaluate(split, invalid, []));
  }
});

test('removing remote files from an otherwise covered suite exposes the missing flow and screen', () => {
  const files = 'Browse remote files';
  const screen = 'src/screens/RemoteFilesScreen.tsx';
  const suite = cases(...Object.entries(inventory).filter(([name]) => name !== files).map(([, steps]) => steps));
  const report = evaluate(suite, inventory, [screen, 'src/Widget.tsx']);
  assert.deepEqual(report.missing.map(gap => gap.flow), [files]);
  assert.deepEqual(report.missingScreens, [screen]);
  assert.equal(report.unobserved.length, 2);
  suite.set('files', {trace: inventory[files], rendered: [screen]});
  assert.deepEqual(evaluate(suite, inventory, [screen]).missing, []);
});

test('only the five approved paths count as viewed without JSX hits and grant no flow credit', () => {
  const approved = [
    'src/components/AppLogsScreen.tsx',
    'src/components/ConnectRequiredScreen.tsx',
    'src/components/GlobalKeychainScreen.tsx',
    'src/components/KnownHostsScreen.tsx',
    'src/components/LicensesScreen.tsx',
  ];
  const other = ['src/components/SettingsScreen.tsx', 'src/other/AppLogsScreen.tsx', 'src/OtherView.tsx'];
  const suite = cases(flows.connect);
  const report = evaluate(suite, flows, [...approved, ...other]);
  assert.deepEqual(report.approvedScreens, approved);
  assert.deepEqual(report.missingScreens, other);
  assert.deepEqual(report.unobserved, other);
  assert.deepEqual(report.missing.map(gap => gap.flow), ['reopen']);
  assert.deepEqual(suite.get('case0').rendered, []);

  suite.get('case0').rendered.push(approved[0]);
  assert.deepEqual(evaluate(suite, flows, approved).approvedScreens, approved.slice(1));
});

test('JSX probe fires only on execution, once per runtime, outside the gallery', () => {
  const compile = file => transformSync('function render(open) { return open ? <View/> : null }', {
    filename: resolve(__dirname, '../../apps/saddle', file), configFile: false, babelrc: false,
    plugins: [require('./e2e-jsx.cjs'), require('@babel/plugin-transform-react-jsx')],
  }).code;
  const logs = [];
  const context = {nativeLoggingHook: text => logs.push(text), React: {createElement() {}}, View: {}};
  runInNewContext(compile('src/Example.tsx') + ';render(false)', context);
  assert.deepEqual(logs, []);
  runInNewContext('render(true); render(true)', context);
  assert.deepEqual(logs, ['SaddleE2E src/Example.tsx']);
  assert.doesNotMatch(compile('src/stories/Fixture.tsx'), /SaddleE2E/);
  assert.doesNotMatch(compile('__tests__/Example.tsx'), /SaddleE2E/);
});

test('only complete, current Android evidence counts, independent of Jest, Storybook and gallery reports', t => {
  const root = mkdtempSync(join(tmpdir(), 'saddle-flow-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  function put(path, data) {
    const file = join(root, path);
    mkdirSync(dirname(file), {recursive: true});
    writeFileSync(file, JSON.stringify(data));
    return digest(file);
  }
  const evidence = {rendered: ['App.tsx'], trace: flows.connect};
  put('artifacts/coverage/ui/coverage-summary.json', evidence);
  put('artifacts/journeys/chat.ui.json', evidence);
  put('artifacts/storybook/index.json', evidence);
  assert.throws(() => loadRun(root), /No complete/);
  put('apps/saddle/App.tsx', 'app');
  put('tools/testing/keyboard_e2e/scenarios.py', 'tests');
  put('tools/testing/run-keyboard-e2e.py', 'runner');
  put('tools/testing/android_emulator.py', 'device');
  put('tools/testing/xr-journeys.json', 'steps');
  const apk = 'saddle-e2e-arm64-v8a.apk';
  const sha256 = put('artifacts/' + apk, 'apk');
  put('artifacts/' + apk + '.inputs', {sha256, app: appInputs(root)});
  const dir = 'artifacts/keyboard-e2e/';
  const path = 'shard-1/Flow.test_one.ui.json';
  const run = {suite: 'saddle-android-e2e-v1', count: 1, apk, sha256, inputs: harnessInputs(root),
    scenarios: {[path]: put(dir + path, evidence)}};
  put(dir + 'run.json', {...run, suite: 'storybook-play'});
  assert.throws(() => loadRun(root), /Wrong suite/);
  put(dir + 'run.json', run);
  put(dir + 'shard-2/Other.test_stale.ui.json', evidence);
  assert.deepEqual([...loadRun(root).keys()], ['Flow.test_one']);
  put(dir + 'run.json', {...run, count: 2});
  assert.throws(() => loadRun(root), /Incomplete/);
  put(dir + 'run.json', run);
  put(dir + path, {...evidence, trace: []});
  assert.throws(() => loadRun(root), /modified/);
  put(dir + path, evidence);
  put('apps/saddle/App.tsx', 'changed');
  assert.throws(() => loadRun(root), /Stale app/);
  put('tools/testing/xr-journeys.json', 'other');
  assert.throws(() => loadRun(root), /stale E2E harness/);
  put('tools/testing/xr-journeys.json', 'steps');
  put('tools/testing/keyboard_e2e/scenarios.py', 'changed');
  assert.throws(() => loadRun(root), /stale E2E harness/);
});

test('changing the E2E builder or the bundled terminal invalidates Android evidence', t => {
  const root = mkdtempSync(join(tmpdir(), 'saddle-e2e-build-'));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  mkdirSync(join(root, 'apps/saddle'), {recursive: true});
  writeFileSync(join(root, 'apps/saddle/App.tsx'), 'app');
  mkdirSync(join(root, 'tools/builds'), {recursive: true});
  for (const name of ['build-android-e2e.sh', 'sync-terminal-assets.ts']) {
    const before = appInputs(root);
    writeFileSync(join(root, 'tools/builds', name), 'changed');
    assert.notEqual(appInputs(root), before, name);
  }
});
