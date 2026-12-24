// Controls for tools/governance/check-ui-journeys.cjs, run with `node --test`.
'use strict';

const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {mkdirSync, mkdtempSync, rmSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {dirname, join} = require('node:path');
const {test} = require('node:test');

const {STAMP, UNFOLDED_STAMP, check, hashCommit, hashWorkingTree, isUiInput} = require('./check-ui-journeys.cjs');

// A git hook exports GIT_DIR, which would send the commits below to the real repository.
for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name];

const SCREEN = 'apps/saddle/src/components/Screen.tsx';

function git(root, ...args) {
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null'];
  const result = spawnSync('git', [...identity, ...args], {cwd: root, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(root, path, content) {
  mkdirSync(dirname(join(root, path)), {recursive: true});
  writeFileSync(join(root, path), content);
}

function commit(root, path, content) {
  write(root, path, content);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', path);
}

function stamp(root, inputs) {
  for (const file of [STAMP, UNFOLDED_STAMP]) write(root, file, JSON.stringify({inputs}));
}

/** A repository with one screen on main, and a feature branch checked out. */
function withRepository(body) {
  const root = mkdtempSync(join(tmpdir(), 'ui-journeys-'));
  try {
    git(root, 'init', '-q', '-b', 'main');
    write(root, '.gitignore', '/artifacts/\n');
    commit(root, SCREEN, 'one');
    git(root, 'switch', '-q', '-c', 'feature');
    body(root);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}

test('UI inputs are the app, its journeys and UI packages, without tests', () => {
  for (const path of [
    SCREEN,
    'apps/saddle/index.journeys.js',
    'tools/testing/xr-journeys.json',
    'apps/saddle/android/app/src/androidTest/java/io/github/gauravmm/saddle/JourneyRecorder.kt',
    'packages/expo-saddle-terminal-input/android/src/main/java/expo/modules/whipterminalinput/WhipTerminalInputView.kt',
    'packages/webview-assets/terminal-search.cjs',
  ]) {
    assert.ok(isUiInput(path), `${path} should count`);
  }
  for (const path of [
    'apps/saddle/__tests__/screen.test.tsx',
    'apps/saddle/src/lib/__tests__/helper.ts',
    'apps/saddle/src/lib/geometry.test.ts',
    'packages/expo-saddle-terminal-input/android/src/test/java/KeyTest.kt',
    'rust/crates/saddle-ssh/src/lib.rs',
    'docs/e2e-remote-host.md',
  ]) {
    assert.ok(!isUiInput(path), `${path} should not count`);
  }
});

test('a UI change fails without a stamp and passes with the stamp of that state', () => {
  withRepository(root => {
    commit(root, SCREEN, 'two');
    const failed = check(root, {});
    assert.equal(failed.ok, false);
    assert.match(failed.message, /record-android-journeys\.py --compare/);
    stamp(root, hashWorkingTree(root).inputs);
    assert.equal(check(root, {}).ok, true);
    commit(root, SCREEN, 'three');
    assert.equal(check(root, {}).ok, false, 'a stamp does not cover a later change');
    write(root, STAMP, 'damaged');
    assert.equal(check(root, {}).ok, false);
  });
});

test('a regular review cannot stand in for an unfolded review or vice versa', () => {
  withRepository(root => {
    commit(root, SCREEN, 'two');
    const initial = hashWorkingTree(root);
    write(root, STAMP, JSON.stringify(initial));
    assert.equal(check(root, {}).ok, false);
    assert.match(check(root, {}).message, /journeys-android-unfolded/);
    stamp(root, initial.inputs);
    assert.equal(check(root, {}).ok, true);
    commit(root, 'tools/testing/android_unfolded.py', 'new toggle step');
    const updated = hashWorkingTree(root);
    assert.notEqual(initial.inputs, updated.inputs);
    assert.equal(initial.app, updated.app);
    write(root, UNFOLDED_STAMP, JSON.stringify(updated));
    assert.equal(check(root, {}).ok, false);
    stamp(root, updated.inputs);
    assert.equal(check(root, {}).ok, true);
  });
});

test('a change outside the UI, or a reverted UI change, passes without a stamp', () => {
  withRepository(root => {
    commit(root, 'docs/notes.md', 'text');
    commit(root, 'apps/saddle/__tests__/screen.test.tsx', 'test');
    assert.equal(check(root, {}).ok, true);
    commit(root, SCREEN, 'two');
    commit(root, SCREEN, 'one');
    assert.equal(check(root, {}).ok, true);
  });
});

test('the committed state is checked, not unpushed edits', () => {
  withRepository(root => {
    commit(root, SCREEN, 'two');
    stamp(root, hashWorkingTree(root).inputs);
    write(root, SCREEN, 'three');
    assert.equal(check(root, {}).ok, true);
    stamp(root, hashWorkingTree(root).inputs);
    assert.equal(check(root, {}).ok, false);
  });
});

test('the range comes from pre-commit, then the upstream branch, then main', () => {
  withRepository(root => {
    commit(root, SCREEN, 'two');
    const shared = git(root, 'rev-parse', 'HEAD');
    git(root, 'branch', 'shared');
    commit(root, 'docs/notes.md', 'text');
    assert.equal(check(root, {}).ok, false);
    assert.equal(check(root, {PRE_COMMIT_FROM_REF: shared, PRE_COMMIT_TO_REF: 'HEAD'}).ok, true);
    git(root, 'branch', '-q', '--set-upstream-to=shared');
    assert.equal(check(root, {}).ok, true);
  });
});

test('the working-tree hash equals the hash of its commit, new and deleted files included', () => {
  withRepository(root => {
    commit(root, 'apps/saddle/src/old.ts', 'old');
    rmSync(join(root, 'apps/saddle/src/old.ts'));
    write(root, 'apps/saddle/src/new.ts', 'new');
    write(root, 'tools/testing/xr-journeys.json', '[]');
    const {inputs, app} = hashWorkingTree(root);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', 'files');
    assert.equal(hashCommit(root, 'HEAD'), inputs);
    write(root, 'tools/testing/xr-journeys.json', '[{}]');
    assert.equal(hashWorkingTree(root).app, app, 'the flow definitions are not built into the APK');
    assert.notEqual(hashWorkingTree(root).inputs, inputs);
  });
});

test('the check does not apply in CI', () => {
  withRepository(root => {
    commit(root, SCREEN, 'two');
    for (const env of [{CI: 'true'}, {GITHUB_ACTIONS: 'true'}]) {
      const result = check(root, env);
      assert.equal(result.ok, true);
      assert.match(result.message, /not applicable in CI/);
    }
  });
});

test('iOS frames track native and shared UI and require a fresh recording after driver changes', () => {
  withRepository(root => {
    const android = hashWorkingTree(root);
    const initial = hashWorkingTree(root, true);
    write(root, 'apps/saddle/ios/HerdR/AppDelegate.swift', 'native');
    const app = hashWorkingTree(root, true);
    assert.notEqual(app.app, initial.app);
    write(root, 'packages/expo-saddle-terminal-input/ios/WhipTerminalInputView.m', 'editing');
    const terminal = hashWorkingTree(root, true);
    assert.notEqual(terminal.app, app.app);
    write(root, 'tools/testing/ios_driver/Driver.swift', 'new gesture');
    const gesture = hashWorkingTree(root, true);
    assert.equal(terminal.app, gesture.app);
    assert.notEqual(terminal.inputs, gesture.inputs);
    assert.deepEqual(hashWorkingTree(root), android);
    write(root, SCREEN, 'two');
    assert.notEqual(hashWorkingTree(root, true).app, gesture.app);
  });
});
