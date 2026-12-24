// Self-test for tools/governance-gate.cjs, run with `node --test`.
'use strict';

const assert = require('node:assert/strict');
const {existsSync, mkdtempSync, readFileSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {test} = require('node:test');

const {ROOT, loadCatalog, main, selectChecks, validateCatalog} = require('../governance-gate.cjs');

const node = process.execPath;
const STAGES = ['commit', 'push', 'ci', 'release'];

function fakeCheck(id, stage, script, tools = []) {
  return {id, stage, summary: `${id} summary`, risk: `${id} risk`, tools, steps: [{argv: [node, '-e', script]}]};
}

function run(argv, catalog) {
  const lines = [];
  const errors = [];
  const code = main(argv, {catalog, log: line => lines.push(line), error: line => errors.push(line), stdio: 'ignore'});
  return {code, output: lines.join('\n'), errors: errors.join('\n')};
}

function withMarkers(body) {
  const directory = mkdtempSync(join(tmpdir(), 'governance-gate-'));
  try {
    return body(name => join(directory, name));
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
}

const touch = path => `require('node:fs').writeFileSync(${JSON.stringify(path)}, '')`;

test('stages are cumulative', () => {
  const catalog = validateCatalog({
    stages: STAGES,
    checks: STAGES.map(stage => fakeCheck(`${stage}-check`, stage, '')),
  });
  const ids = stage => selectChecks(catalog, {stage, ids: []}).map(check => check.id);
  assert.deepEqual(ids('commit'), ['commit-check']);
  assert.deepEqual(ids('push'), ['commit-check', 'push-check']);
  assert.deepEqual(ids('ci'), ['commit-check', 'push-check', 'ci-check']);
  assert.deepEqual(ids('release'), ['commit-check', 'push-check', 'ci-check', 'release-check']);
});

test('unknown check ids and stages are rejected before anything runs', () => {
  withMarkers(marker => {
    const catalog = {stages: STAGES, checks: [fakeCheck('real', 'push', touch(marker('ran')))]};
    const unknownId = run(['--check', 'real', '--check', 'imaginary'], catalog);
    assert.equal(unknownId.code, 2);
    assert.match(unknownId.errors, /unknown check id: imaginary/);
    const unknownStage = run(['--stage', 'deploy'], catalog);
    assert.equal(unknownStage.code, 2);
    assert.match(unknownStage.errors, /unknown stage `deploy`/);
    assert.equal(run(['--stage', 'push', '--check', 'real'], catalog).code, 2);
    assert.equal(run([], catalog).code, 2);
    assert.equal(existsSync(marker('ran')), false);
  });
});

test('a missing required tool fails the check without running it', () => {
  withMarkers(marker => {
    const catalog = {
      stages: STAGES,
      checks: [fakeCheck('needs-tool', 'push', touch(marker('ran')), ['saddle-gate-no-such-tool'])],
    };
    const result = run(['--stage', 'push'], catalog);
    assert.equal(result.code, 1);
    assert.match(result.output, /MISSING-TOOL\s+needs-tool/);
    assert.match(result.output, /saddle-gate-no-such-tool/);
    assert.equal(existsSync(marker('ran')), false);
  });
});

test('every selected check runs after an earlier failure', () => {
  withMarkers(marker => {
    const catalog = {
      stages: STAGES,
      checks: [
        fakeCheck('fails-first', 'commit', 'process.exit(3)'),
        fakeCheck('missing-second', 'commit', '', ['saddle-gate-no-such-tool']),
        fakeCheck('runs-third', 'push', touch(marker('third'))),
      ],
    };
    const result = run(['--stage', 'push'], catalog);
    assert.equal(result.code, 1);
    assert.match(result.output, /FAIL\s+fails-first .*exited 3/);
    assert.match(result.output, /PASS\s+runs-third/);
    assert.match(result.output, /1\/3 passed/);
    assert.equal(existsSync(marker('third')), true);
  });
});

test('a step failure does not stop later steps of the same check', () => {
  withMarkers(marker => {
    const check = fakeCheck('two-steps', 'commit', 'process.exit(1)');
    check.steps.push({argv: [node, '-e', touch(marker('second-step'))]});
    const result = run(['--check', 'two-steps'], {stages: STAGES, checks: [check]});
    assert.equal(result.code, 1);
    assert.equal(existsSync(marker('second-step')), true);
  });
});

test('malformed catalog entries are rejected', () => {
  const base = fakeCheck('entry', 'push', '');
  assert.throws(() => validateCatalog({stages: STAGES, checks: [{...base, skip: true}]}), /unknown field `skip`/);
  assert.throws(() => validateCatalog({stages: STAGES, checks: [{...base, stage: 'later'}]}), /unknown stage/);
  assert.throws(() => validateCatalog({stages: STAGES, checks: [base, base]}), /duplicate id/);
  assert.throws(() => validateCatalog({stages: STAGES, checks: [{...base, steps: []}]}), /steps must be/);
});

test('the real catalog is valid and CI runs every check up to the ci stage', () => {
  const catalog = loadCatalog();
  const workflow = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const invoked = [...workflow.matchAll(/governance-gate\.cjs --check ([a-z0-9-]+)/g)].map(match => match[1]);
  const expected = selectChecks(catalog, {stage: 'ci', ids: []}).map(check => check.id);
  assert.deepEqual([...invoked].sort(), [...expected].sort(), 'ci.yml must invoke each ci-stage check exactly once');
});

test('simulation runs on maintainer hardware and only static dead-code checks run in CI', () => {
  const workflow = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.doesNotMatch(workflow, /tools\/(?:testing\/)?(?:run-(?:keyboard-e2e|ios-e2e|mobile-tests)|e2e-emulator|record-android-journeys)\b/);
  const catalog = loadCatalog();
  assert.equal(catalog.checks.find(check => check.id === 'dead-code-static').stage, 'push');
  assert.equal(catalog.checks.find(check => check.id === 'dead-code').stage, 'release');
});
