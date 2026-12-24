'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const { measure, exceedsCap } = require('./check-ui-divergence.cjs');

function score(text, name = 'screen.tsx') {
  const options = { noLib: true, noResolve: true, jsx: ts.JsxEmit.Preserve };
  const host = ts.createCompilerHost(options);
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
  host.getSourceFile = path => (path === name ? file : undefined);
  const program = ts.createProgram([name], options, host);
  return measure(file, program.getTypeChecker());
}

test('combining or splitting guards does not change the weight of their bodies', () => {
  const guard = "if (Platform.OS === 'ios')";
  const separate = score(`shared(); ${guard} one(); ${guard} two();`);
  assert.deepEqual(separate, { exclusive: 2, total: 3 });
  assert.deepEqual(score(`shared(); ${guard} { one(); two(); }`), separate);
  assert.deepEqual(score("shared(); Platform.OS === 'ios' && (one(), two());"), separate);
  assert.deepEqual(score("shared(); if(Platform.OS !== 'ios') return; one(); two();"), separate);
});

test('aliases, conditional JSX, selects and folded styles count both platform payloads', () => {
  const prefix = "import {Platform as P} from 'react-native'; const apple = P.OS === 'ios';";
  assert.equal(score(prefix + 'const a = apple ? <A/> : <B/>;').exclusive, 2);
  assert.equal(score('Platform.select({android: x, native: y, web: z});').exclusive, 2);
  assert.equal(score("switch (Platform.OS) {case 'ios': a(); break; default: b();}").exclusive, 2);
  assert.equal(score('const s = "p-2 ios:p-4 android:p-1";').exclusive, 2);
  assert.equal(score('if (active) doSomething();').exclusive, 0);
});

test('whole platform files count and the threshold is checked before rounding', () => {
  const { total, exclusive } = score('export const Screen = () => <A/>;', 'Screen.android.tsx');
  assert.ok(total > 0);
  assert.equal(exclusive, total);
  assert.equal(exceedsCap(2, 100), false);
  assert.equal(exceedsCap(2001, 100000), true);
  assert.equal(exceedsCap(0, 0), true);
});

test('a platform-only helper retains its weight including nested calls', () => {
  const helpers = 'function first() { second(); } const second = () => { a(); b(); c(); };';
  assert.ok(score(helpers + "if (Platform.OS === 'ios') first();").exclusive >= 5);
  assert.equal(score(helpers + "if (Platform.OS === 'ios') first(); else first();").exclusive, 2);
});

test('bracket access, selected booleans and reordered runtime guards keep their payload', () => {
  assert.equal(score("if (Platform['OS'] === 'ios') render();").exclusive, 1);
  assert.equal(
    score('const apple = Platform.select({ios:true, android:false}); if (apple) render();').exclusive,
    1,
  );
  const first = score("active && Platform.OS === 'ios' && <A/>");
  assert.ok(first.exclusive > 0);
  assert.deepEqual(first, score("Platform.OS === 'ios' && active && <A/>"));
});

test('accepted camera and XR implementations exclude neither siblings nor unrelated files', () => {
  const root = require('node:path').resolve(__dirname, '../../apps/saddle/src');
  for (const [file, name] of [
    ['components/SettingsScreen.tsx', 'XrSettings'],
    ['browser/BrowserQrScanner.tsx', 'CameraQrScanner'],
    ['hooks/usePresentationSize.ts', 'usePresentationSize'],
  ]) {
    const code = `export function ${name}(){if(Platform.OS==='ios') a();} if(Platform.OS==='android') b();`;
    assert.equal(score(code, root + '/' + file).exclusive, 1);
    assert.equal(score(code).exclusive, 2);
  }
});
