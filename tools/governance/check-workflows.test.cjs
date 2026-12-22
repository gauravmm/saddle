// Tests for tools/governance/check-workflows.cjs, run with `node --test`.
// Each rule has a positive control (a compliant fixture passes) and a
// negative control (one mutation fails with the expected message).
'use strict';

const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {mkdirSync, mkdtempSync, rmSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {dirname, join} = require('node:path');
const {test} = require('node:test');

const {checkRepository, parseYaml} = require('./check-workflows.cjs');

const SHA = 'a'.repeat(40);
const JAR = Buffer.from('fake wrapper jar');
const JAR_SHA = createHash('sha256').update(JAR).digest('hex');
const PROPERTIES = `distributionUrl=https\\://services.gradle.org/distributions/gradle-9.4.1-bin.zip\ndistributionSha256Sum=${'b'.repeat(64)}\n`;

const GOOD_WORKFLOW = `name: CI
on:
  push:
    branches: [main]
  pull_request:
permissions:
  contents: read
jobs:
  build:
    runs-on: ubuntu-24.04
    steps:
      - name: Check out
        uses: actions/checkout@${SHA} # v7
        with:
          persist-credentials: false
      - uses: ./.github/actions/local
      - name: Script
        run: |
          echo "uses: actions/checkout@v1"
          echo 'permissions: write-all'
        shell: bash
`;

function policy(allowlist = []) {
  return {writePermissionAllowlist: allowlist, gradleWrapper: {jarSha256: JAR_SHA}};
}

function repo(files, body) {
  const root = mkdtempSync(join(tmpdir(), 'check-workflows-'));
  const all = {
    '.github/workflows/ci.yml': GOOD_WORKFLOW,
    'apps/saddle/android/gradle/wrapper/gradle-wrapper.properties': PROPERTIES,
    'apps/saddle/android/gradle/wrapper/gradle-wrapper.jar': JAR,
    ...files,
  };
  try {
    for (const [path, content] of Object.entries(all)) {
      if (content === null) continue;
      mkdirSync(dirname(join(root, path)), {recursive: true});
      writeFileSync(join(root, path), content);
    }
    return body(root);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}

const failuresFor = (files, allowlist) => repo(files, root => checkRepository(root, policy(allowlist)));
const mutate = (from, to) => ({'.github/workflows/ci.yml': GOOD_WORKFLOW.replace(from, to)});

test('positive control: a compliant repository passes', () => {
  assert.deepEqual(failuresFor({}), []);
});

test('uses must be pinned to a 40-hex SHA', () => {
  assert.match(failuresFor(mutate(`checkout@${SHA}`, 'checkout@v7')).join('\n'), /not pinned to a 40-hex commit SHA/);
  assert.match(failuresFor(mutate(`checkout@${SHA}`, `checkout@${'A'.repeat(40)}`)).join('\n'), /not pinned/);
  const reusable = GOOD_WORKFLOW.replace('jobs:\n', 'jobs:\n  reuse:\n    uses: owner/repo/.github/workflows/x.yml@main\n');
  assert.match(failuresFor({'.github/workflows/ci.yml': reusable}).join('\n'), /job reuse: `owner\/repo.*not pinned/);
  const docker = GOOD_WORKFLOW.replace('uses: ./.github/actions/local', 'uses: docker://alpine:3');
  assert.match(failuresFor({'.github/workflows/ci.yml': docker}).join('\n'), /not pinned by sha256 digest/);
  const dockerPinned = GOOD_WORKFLOW.replace('uses: ./.github/actions/local', `uses: docker://alpine@sha256:${'c'.repeat(64)}`);
  assert.deepEqual(failuresFor({'.github/workflows/ci.yml': dockerPinned}), []);
});

test('local composite actions are checked too', () => {
  const action = `name: Local\nruns:\n  using: composite\n  steps:\n    - uses: actions/cache@${SHA}\n`;
  assert.deepEqual(failuresFor({'.github/actions/local/action.yml': action}), []);
  const unpinned = action.replace(`@${SHA}`, '@v4');
  assert.match(failuresFor({'.github/actions/local/action.yml': unpinned}).join('\n'), /action\.yml step 1: `actions\/cache@v4` is not pinned/);
});

test('a top-level permissions block is required and may not grant write', () => {
  assert.match(failuresFor(mutate('permissions:\n  contents: read\n', '')).join('\n'), /missing top-level `permissions:`/);
  assert.match(failuresFor(mutate('  contents: read\n', '  contents: write\n')).join('\n'), /top-level permissions grant `contents: write`/);
  assert.match(failuresFor(mutate('permissions:\n  contents: read\n', 'permissions: write-all\n')).join('\n'), /grant `\*: write`/);
  assert.deepEqual(failuresFor(mutate('permissions:\n  contents: read\n', 'permissions: {}\n')), []);
  assert.deepEqual(failuresFor(mutate('permissions:\n  contents: read\n', 'permissions: read-all\n')), []);
});

test('job write permissions need an allowlist entry, and unused entries fail', () => {
  const writing = mutate('    runs-on: ubuntu-24.04\n', '    runs-on: ubuntu-24.04\n    permissions:\n      contents: read\n      checks: write\n');
  assert.match(failuresFor(writing).join('\n'), /job build: grants `checks: write` without an entry/);
  const entry = {workflow: 'ci.yml', job: 'build', scope: 'checks', reason: 'publishes check runs'};
  assert.deepEqual(failuresFor(writing, [entry]), []);
  assert.match(failuresFor({}, [entry]).join('\n'), /unused write allowlist entry ci\.yml build checks/);
  const writeAll = mutate('    runs-on: ubuntu-24.04\n', '    runs-on: ubuntu-24.04\n    permissions: write-all\n');
  assert.match(failuresFor(writeAll, [entry]).join('\n'), /grants `\*: write`/);
});

test('actions/checkout must set persist-credentials: false', () => {
  assert.match(failuresFor(mutate('          persist-credentials: false\n', '          fetch-depth: 0\n')).join('\n'), /must set `persist-credentials: false`/);
  assert.match(failuresFor(mutate('persist-credentials: false', 'persist-credentials: true')).join('\n'), /persist-credentials/);
  assert.match(failuresFor(mutate('        with:\n          persist-credentials: false\n', '')).join('\n'), /persist-credentials/);
  assert.deepEqual(failuresFor(mutate('persist-credentials: false', "persist-credentials: 'false'")), []);
});

test('pull_request_target is rejected in every trigger form', () => {
  assert.match(failuresFor(mutate('  pull_request:\n', '  pull_request_target:\n')).join('\n'), /pull_request_target/);
  const list = GOOD_WORKFLOW.replace(/on:\n( {2}.*\n)+?permissions/, 'on: [push, pull_request_target]\npermissions');
  assert.match(failuresFor({'.github/workflows/ci.yml': list}).join('\n'), /pull_request_target/);
  const scalar = GOOD_WORKFLOW.replace(/on:\n( {2}.*\n)+?permissions/, 'on: pull_request_target\npermissions');
  assert.match(failuresFor({'.github/workflows/ci.yml': scalar}).join('\n'), /pull_request_target/);
});

test('the wrapper needs distributionSha256Sum and the pinned jar', () => {
  const properties = 'apps/saddle/android/gradle/wrapper/gradle-wrapper.properties';
  assert.match(failuresFor({[properties]: PROPERTIES.replace(/distributionSha256Sum=.*\n/, '')}).join('\n'), /lacks distributionSha256Sum/);
  assert.match(failuresFor({[properties]: PROPERTIES.replace(/[=]b+/, '=short')}).join('\n'), /lacks distributionSha256Sum/);
  const jar = 'apps/saddle/android/gradle/wrapper/gradle-wrapper.jar';
  assert.match(failuresFor({[jar]: Buffer.from('tampered')}).join('\n'), /gradle-wrapper\.jar sha256 .* differs from the pinned/);
  assert.match(failuresFor({[jar]: null}).join('\n'), /gradle-wrapper\.jar is missing/);
});

test('unparseable workflows fail closed', () => {
  assert.match(failuresFor(mutate('    runs-on:', '\truns-on:')).join('\n'), /cannot parse: .*tab/);
  assert.match(failuresFor(mutate('    runs-on: ubuntu-24.04\n', '    runs-on: ubuntu-24.04\n    runs-on: again\n')).join('\n'), /duplicate key/);
  assert.match(failuresFor(mutate('  pull_request:\n', '  pull_request: &anchor\n')).join('\n'), /anchors/);
});

test('the YAML reader handles block scalars, flow collections and comments', () => {
  const parsed = parseYaml(`a: 'x # not a comment' # comment\nb: [1, "two", {c: d}]\nc: >-\n  folded: text\n  - not a list\nd:\n- e\n- f: g\n  h: true\n`);
  assert.deepEqual(parsed, {a: 'x # not a comment', b: ['1', 'two', {c: 'd'}], c: '<block scalar>', d: ['e', {f: 'g', h: true}]});
});
