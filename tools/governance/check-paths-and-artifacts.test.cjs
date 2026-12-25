// Controls for tools/governance/check-paths-and-artifacts.cjs, run with `node --test`.
'use strict';

const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {mkdirSync, mkdtempSync, rmSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {test} = require('node:test');

const {check, forbiddenReason, trackedPaths} = require('./check-paths-and-artifacts.cjs');

const NFC_E = '\u00E9'; // precomposed e-acute
const NFD_E = 'e\u0301'; // e + combining acute accent

test('build artifacts and local secrets are rejected (positive controls)', () => {
  for (const path of [
    'apps/saddle/android/app/app-release.apk',
    'dist/app.AAB',
    'apps/saddle/android/app/build/outputs/x.txt',
    'tools/__pycache__/report.cpython-312.pyc',
    'tools/report.pyc',
    '.env',
    'apps/saddle/.env.production',
    'apps/saddle/android/app/release.keystore',
    'upload.jks',
    'private/upload.P12',
    'password.dpapi',
    'upload-keystore.properties',
  ]) {
    assert.ok(forbiddenReason(path), `${path} should be rejected`);
  }
});

test('ordinary source, templates and the debug keystore pass (negative controls)', () => {
  for (const path of [
    'apps/saddle/android/app/debug.keystore',
    'apps/saddle/ios/.xcode.env',
    '.env.example',
    'tools/builds/build-ios.sh',
    'apps/saddle/android/app/build.gradle',
    'rust/crates/saddle-ssh/src/builder/mod.rs',
    'docs/apk-signing.md',
  ]) {
    assert.equal(forbiddenReason(path), null, `${path} should pass`);
  }
  assert.ok(forbiddenReason('other/debug.keystore'), 'only the reviewed debug keystore path is allowed');
});

test('case-insensitive collisions are rejected, including directory prefixes', () => {
  assert.equal(check(['docs/README.md', 'docs/readme.md']).length, 1);
  assert.match(check(['Docs/a.md', 'docs/b.md'])[0], /Docs <-> docs: .*case-insensitive/);
  assert.deepEqual(check(['docs/a.md', 'docs/b.md', 'Makefile']), []);
});

test('Unicode NFC collisions from a real index are rejected; distinct names pass', () => {
  const root = mkdtempSync(join(tmpdir(), 'paths-and-artifacts-'));
  try {
    mkdirSync(join(root, 'notes'));
    writeFileSync(join(root, 'notes', `caf${NFC_E}.txt`), 'a');
    writeFileSync(join(root, 'notes', `caf${NFD_E}.txt`), 'b');
    writeFileSync(join(root, 'notes', 'cafe.txt'), 'c');
    for (const argv of [['init', '-q'], ['-c', 'core.precomposeUnicode=false', 'add', '-A']]) {
      assert.equal(spawnSync('git', argv, {cwd: root}).status, 0);
    }
    const paths = trackedPaths(root);
    if (paths.length < 3) return; // the file system itself normalises names (macOS): nothing to collide
    const problems = check(paths);
    assert.equal(problems.length, 1, problems.join('\n'));
    assert.match(problems[0], /NFC normalisation/);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
