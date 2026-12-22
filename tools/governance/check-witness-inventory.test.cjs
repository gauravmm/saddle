// Tests for tools/governance/check-witness-inventory.cjs, run with `node --test`.
// Each rule has a positive control (complete passing results pass) and
// negative controls (one mutation of the results fails with the expected
// message).
'use strict';

const assert = require('node:assert/strict');
const {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {dirname, join} = require('node:path');
const {test} = require('node:test');

const {INVENTORY_DIR, loadInventories, main, parseJestJson, parseJunitXml, parseLibtest, validateInventory, verify} = require('./check-witness-inventory.cjs');

const JEST = {kind: 'jest', file: 'apps/saddle/__tests__/lock.test.ts', name: 'locks on background', guards: 'Fixture witness.'};
const JEST_TWICE = {kind: 'jest', file: 'apps/saddle/__tests__/lock.test.ts', name: 'rejects input', count: 2, guards: 'Two cases.'};
const RUST = {kind: 'rust', crate: 'saddle-ssh', test: 'ssh::tests::rejects_weak_keys', guards: 'Weak keys.'};
const RUST_TARGET = {kind: 'rust', crate: 'agent-core', target: 'delegation', test: 'keeps_parentage', guards: 'Integration target.'};
const KOTLIN = {kind: 'kotlin', class: 'io.example.VaultTest', method: 'tamperedEnvelopeIsRefused', guards: 'Tamper.'};
const PYTHON = {kind: 'python', id: 'test_report.ReportTest.test_symlinked_index_is_rejected', guards: 'Symlink.'};
const MANUAL_RUST = {kind: 'rust', crate: 'saddle-ssh', test: 'ssh::tests::live_matrix', manual: true, reason: 'Needs a live server.', guards: 'Live.'};

function withInventories(stages, body) {
  const directory = mkdtempSync(join(tmpdir(), 'witness-inventory-'));
  try {
    for (const [stage, witnesses] of Object.entries(stages)) {
      writeFileSync(join(directory, `${stage}.json`), JSON.stringify({description: `${stage} witnesses`, witnesses}));
    }
    return body(directory);
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
}

const ROOT = '/repo';

function jestReport(assertions, overrides = {}) {
  return {
    numPendingTests: 0,
    numTodoTests: 0,
    wasInterrupted: false,
    testResults: [{name: `${ROOT}/apps/saddle/__tests__/lock.test.ts`, assertionResults: assertions}],
    ...overrides,
  };
}

const passed = fullName => ({fullName, status: 'passed', failing: false, invocations: 1, retryReasons: []});
const GOOD_JEST = [passed('locks on background'), passed('rejects input'), passed('rejects input')];

// Fake cargo metadata: saddle-ssh's lib target is named whip_ssh, as in the repository.
const METADATA = {
  packages: [
    {name: 'saddle-ssh', manifest_path: '/repo/rust/crates/saddle-ssh/Cargo.toml', targets: [{name: 'whip_ssh', kind: ['staticlib', 'lib'], src_path: '/repo/rust/crates/saddle-ssh/src/lib.rs'}]},
    {
      name: 'agent-core',
      manifest_path: '/repo/rust/crates/agent-core/Cargo.toml',
      targets: [
        {name: 'agent_core', kind: ['lib'], src_path: '/repo/rust/crates/agent-core/src/lib.rs'},
        {name: 'delegation', kind: ['test'], src_path: '/repo/rust/crates/agent-core/tests/delegation.rs'},
      ],
    },
  ],
};

const LIBTEST = `   Compiling saddle-ssh v0.1.0
     Running unittests src/lib.rs (rust/target/debug/deps/whip_ssh-0123456789abcdef)

running 3 tests
test ssh::tests::rejects_weak_keys ... ok
test ssh::tests::live_matrix ... ignored, run through tests/live-ssh.sh
test ssh::tests::needs_fish ... ignored, requires fish

test result: ok. 1 passed; 0 failed; 2 ignored; 0 measured; 0 filtered out; finished in 0.01s

     Running tests/delegation.rs (rust/target/debug/deps/delegation-fedcba9876543210)

running 1 test
test keeps_parentage ... ok

test result: ok. 1 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s

   Doc-tests whip_ssh

running 1 test
test src/lib.rs - doc (line 3) ... ok
`;

const LIST = `     Running unittests src/lib.rs (rust/target/debug/deps/whip_ssh-0123456789abcdef)
ssh::tests::rejects_weak_keys: test
ssh::tests::live_matrix: test
`;

const JUNIT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="io.example.VaultTest" tests="2">
  <testcase name="tamperedEnvelopeIsRefused" classname="io.example.VaultTest" time="0.01"/>
  <testcase name="other" classname="io.example.VaultTest" time="0.01"><system-out><![CDATA[</testcase><testcase name="tamperedEnvelopeIsRefused" classname="io.example.VaultTest"><failure/>]]></system-out></testcase>
</testsuite>
`;

const PYTHON_REPORT = {discovered: 1, duplicates: [], tests: [{id: PYTHON.id, outcome: 'passed'}]};

function goodResults() {
  return {
    jest: parseJestJson(jestReport(GOOD_JEST), ROOT),
    rust: parseLibtest(LIBTEST, METADATA),
    kotlin: {cases: parseJunitXml(JUNIT, 'fixture').map(c => ({key: `${c.classname}#${c.name}`, status: c.status})), problems: []},
    python: {cases: PYTHON_REPORT.tests.map(t => ({key: t.id, status: t.outcome})), problems: []},
  };
}

function check(witnesses, results, options) {
  return withInventories({push: witnesses, ci: [], release: []}, directory => verify(loadInventories('release', directory), results, options));
}

const ALL = [JEST, JEST_TWICE, RUST, RUST_TARGET, KOTLIN, PYTHON];

test('positive control: every witness present once and passed', () => {
  const outcome = check(ALL, goodResults());
  assert.deepEqual(outcome.failures, []);
  assert.deepEqual(outcome.verified, {jest: 2, rust: 2, kotlin: 1, python: 1});
});

test('a missing witness fails for every kind', () => {
  const results = goodResults();
  for (const kind of Object.keys(results)) results[kind] = {cases: [], problems: []};
  const {failures} = check(ALL, results);
  assert.equal(failures.length, ALL.length);
  for (const failure of failures) assert.match(failure, /missing witness/);
});

test('Jest: failed, skipped, todo, test.failing and retried witnesses fail', () => {
  const variants = [
    [{...passed('locks on background'), status: 'failed'}, /did not pass \(failed\)/],
    [{...passed('locks on background'), status: 'pending'}, /did not pass \(pending\)/],
    [{...passed('locks on background'), status: 'todo'}, /did not pass \(todo\)/],
    [{...passed('locks on background'), failing: true}, /declared test\.failing/],
    [{...passed('locks on background'), invocations: 2, retryReasons: ['flaky']}, /only after a retry/],
  ];
  for (const [assertion, message] of variants) {
    const results = {jest: parseJestJson(jestReport([assertion, passed('rejects input'), passed('rejects input')]), ROOT)};
    const {failures} = check([JEST, JEST_TWICE], results);
    assert.ok(failures.some(failure => message.test(failure)), `${JSON.stringify(assertion)}: ${failures.join('; ')}`);
  }
});

test('Jest: pending or todo anywhere in the run fails even for non-witnesses', () => {
  for (const field of ['numPendingTests', 'numTodoTests']) {
    const report = jestReport([...GOOD_JEST, {...passed('unrelated'), status: field === 'numTodoTests' ? 'todo' : 'pending'}], {[field]: 1});
    const {failures} = check([JEST, JEST_TWICE], {jest: parseJestJson(report, ROOT)});
    assert.ok(failures.some(failure => failure.includes(`${field} = 1`)), failures.join('; '));
    assert.ok(failures.some(failure => failure.includes('unrelated')), failures.join('; '));
  }
  assert.throws(() => parseJestJson({testResults: []}), /missing numPendingTests/);
});

test('multiplicity: a witness must run exactly `count` times', () => {
  const once = {jest: parseJestJson(jestReport([passed('locks on background'), passed('rejects input')]), ROOT)};
  assert.match(check([JEST, JEST_TWICE], once).failures.join('\n'), /ran 1 times, inventory expects 2/);
  const twice = {jest: parseJestJson(jestReport([passed('locks on background'), passed('locks on background'), passed('rejects input'), passed('rejects input')]), ROOT)};
  assert.match(check([JEST, JEST_TWICE], twice).failures.join('\n'), /ran 2 times, inventory expects 1/);
});

test('Rust libtest: ignored or failed witnesses fail; ignored non-witnesses are allowed', () => {
  const ignoredWitness = {...RUST, test: 'ssh::tests::needs_fish'};
  const {failures} = check([ignoredWitness], {rust: parseLibtest(LIBTEST, METADATA)});
  assert.match(failures.join('\n'), /did not pass \(ignored, requires fish\)/);
  assert.deepEqual(check([RUST], {rust: parseLibtest(LIBTEST, METADATA)}).failures, []);
  const failed = LIBTEST.replace('rejects_weak_keys ... ok', 'rejects_weak_keys ... FAILED');
  assert.match(check([RUST], {rust: parseLibtest(failed, METADATA)}).failures.join('\n'), /did not pass \(failed\)/);
});

test('Rust libtest: binaries map to nextest IDs, doc tests are skipped, unmappable output fails closed', () => {
  const keys = parseLibtest(LIBTEST, METADATA).cases.map(c => c.key);
  assert.ok(keys.includes('saddle-ssh ssh::tests::rejects_weak_keys'));
  assert.ok(keys.includes('agent-core::delegation keeps_parentage'));
  assert.ok(!keys.some(key => key.includes('src/lib.rs')));
  assert.throws(() => parseLibtest(LIBTEST.replace('delegation-fedcba', 'renamed-fedcba'), METADATA), /cannot map test binary renamed/);
  assert.throws(() => parseLibtest('test a ... ok\n', METADATA), /no `Running/);
});

test('Rust nextest JUnit uses the same identifiers', () => {
  const xml = '<testsuites><testsuite name="saddle-ssh"><testcase name="ssh::tests::rejects_weak_keys" classname="saddle-ssh"/></testsuite></testsuites>';
  const cases = parseJunitXml(xml, 'nextest').map(c => ({key: `${c.classname} ${c.name}`, status: c.status}));
  assert.deepEqual(check([RUST], {rust: {cases, problems: []}}).failures, []);
  const flaky = xml.replace('/>', '><flakyFailure message="x"/></testcase>');
  const flakyCases = parseJunitXml(flaky, 'nextest').map(c => ({key: `${c.classname} ${c.name}`, status: c.status}));
  assert.match(check([RUST], {rust: {cases: flakyCases, problems: []}}).failures.join('\n'), /only after a retry/);
});

test('JUnit: CDATA cannot fake a testcase; skipped, failure and error fail; entities decode', () => {
  const cases = parseJunitXml(JUNIT, 'fixture');
  assert.equal(cases.length, 2);
  for (const [child, status] of [['<skipped/>', 'skipped'], ['<failure message="m"/>', 'failed'], ['<error/>', 'failed']]) {
    const xml = JUNIT.replace('time="0.01"/>', `time="0.01">${child}</testcase>`);
    assert.equal(parseJunitXml(xml, 'fixture')[0].status, status);
  }
  const escaped = parseJunitXml('<testsuite><testcase name="a &amp; b&#x21;" classname="C"/></testsuite>', 'fixture');
  assert.equal(escaped[0].name, 'a & b!');
  assert.throws(() => parseJunitXml('<html/>', 'fixture'), /no <testsuite>/);
});

test('Python: skipped, failed and expected-failure witnesses fail', () => {
  for (const outcome of ['skipped', 'failed', 'error', 'expected_failure', 'unexpected_success']) {
    const {failures} = check([PYTHON], {python: {cases: [{key: PYTHON.id, status: outcome}], problems: []}});
    assert.match(failures.join('\n'), new RegExp(`did not pass \\(${outcome}\\)`));
  }
});

test('a kind with no results is reported, not failed, so each CI job verifies its own kinds', () => {
  const outcome = check([JEST, PYTHON], {python: goodResults().python});
  assert.deepEqual(outcome.failures, []);
  assert.deepEqual(outcome.notVerified, {jest: 1});
});

test('manual witnesses are not run but must resolve', () => {
  const rustList = parseLibtest(LIST, METADATA, {listing: true});
  const resolved = check([MANUAL_RUST], {}, {rustList});
  assert.deepEqual(resolved.failures, []);
  assert.equal(resolved.manual[0].resolved, true);
  const gone = check([{...MANUAL_RUST, test: 'ssh::tests::renamed'}], {}, {rustList});
  assert.match(gone.failures.join('\n'), /manual witness does not resolve/);
  // Ignored in an automated run is fine for a manual witness.
  assert.deepEqual(check([MANUAL_RUST], {rust: parseLibtest(LIBTEST, METADATA)}).failures, []);

  const root = mkdtempSync(join(tmpdir(), 'witness-sources-'));
  try {
    const source = join(root, 'apps/app/android/app/src/androidTest/java/io/example/DeviceTest.kt');
    mkdirSync(dirname(source), {recursive: true});
    writeFileSync(source, 'package io.example\nclass DeviceTest {\n  @Test fun presentsPrivately() {}\n}\n');
    const manualKotlin = {kind: 'kotlin', class: 'io.example.DeviceTest', method: 'presentsPrivately', manual: true, reason: 'Device only.', guards: 'XR.'};
    assert.deepEqual(check([manualKotlin], {}, {root}).failures, []);
    assert.match(check([{...manualKotlin, method: 'removed'}], {}, {root}).failures.join('\n'), /does not resolve/);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});

test('malformed inventories are rejected', () => {
  const bad = [
    [{...JEST, skip: true}, /unknown field `skip`/],
    [{...JEST, guards: ''}, /`guards` must be a non-empty string/],
    [{...JEST, guards: 'two\nlines'}, /one line/],
    [{...JEST, file: '/abs/lock.test.ts'}, /repository-relative/],
    [{...JEST, file: 'apps/../lock.test.ts'}, /repository-relative/],
    [{...JEST, count: 1}, /`count` must be an integer >= 2/],
    [{...JEST, manual: true, reason: 'x'}, /only rust and kotlin witnesses may be manual/],
    [{...MANUAL_RUST, reason: undefined}, /needs a `reason`/],
    [{...RUST, reason: 'x'}, /only for manual witnesses/],
    [{...RUST, kind: 'go'}, /kind must be one of/],
    [{kind: 'rust', crate: 'saddle-ssh', guards: 'x'}, /`test` must be a non-empty string/],
  ];
  for (const [entry, message] of bad) {
    assert.throws(() => validateInventory({description: 'd', witnesses: [JSON.parse(JSON.stringify(entry))]}, 'fixture'), message);
  }
  assert.throws(() => validateInventory({description: 'd', witnesses: [], extra: 1}, 'fixture'), /unknown top-level field/);
});

test('stages are cumulative, commit has no inventory, and duplicates across stages are rejected', () => {
  withInventories({push: [JEST], ci: [RUST], release: [MANUAL_RUST]}, directory => {
    assert.deepEqual(loadInventories('commit', directory), []);
    assert.deepEqual(loadInventories('push', directory).map(w => w.kind), ['jest']);
    assert.deepEqual(loadInventories('ci', directory).map(w => w.kind), ['jest', 'rust']);
    assert.equal(loadInventories('release', directory).length, 3);
  });
  withInventories({push: [JEST], ci: [JEST], release: []}, directory => {
    assert.throws(() => loadInventories('ci', directory), /duplicate witness .*also in push\.json/);
  });
  withInventories({push: [JEST], release: []}, directory => {
    assert.throws(() => loadInventories('ci', directory), /missing inventory/);
  });
});

test('the repository inventories are valid, and every entry has a guards note', () => {
  const witnesses = loadInventories('release', INVENTORY_DIR);
  assert.ok(witnesses.length > 0);
  for (const stage of ['push', 'ci', 'release']) {
    const inventory = JSON.parse(readFileSync(join(INVENTORY_DIR, `${stage}.json`), 'utf8'));
    assert.ok(inventory.witnesses.length > 0, `${stage}.json is empty`);
  }
  assert.ok(witnesses.filter(w => w.stage === 'release').every(w => w.manual), 'release.json entries are manual');
});

test('CLI: verify exits 0 on pass, 1 on a failing witness, 2 on bad input', () => {
  withInventories({push: [JEST, JEST_TWICE], ci: [], release: []}, inventoryDir => {
    const results = mkdtempSync(join(tmpdir(), 'witness-results-'));
    try {
      const run = (report, extra = []) => {
        writeFileSync(join(results, 'jest.json'), JSON.stringify(report));
        const lines = [];
        const code = main(['verify', '--stage', 'push', '--jest', join(results, 'jest.json'), ...extra], {root: ROOT, inventoryDir, log: line => lines.push(line), error: line => lines.push(line)});
        return {code, output: lines.join('\n')};
      };
      assert.equal(run(jestReport(GOOD_JEST)).code, 0);
      const failing = run(jestReport([passed('locks on background'), passed('rejects input')]));
      assert.equal(failing.code, 1);
      assert.match(failing.output, /FAIL \[jest\] witness ran 1 times/);
      assert.equal(run({not: 'jest'}).code, 2);
      assert.equal(run(jestReport(GOOD_JEST), ['--bogus', 'x']).code, 2);
      assert.equal(main(['verify', '--stage', 'push'], {root: ROOT, inventoryDir, log: () => {}, error: () => {}}), 2);
      assert.equal(main(['verify', '--stage', 'deploy', '--jest', 'x'], {root: ROOT, inventoryDir, log: () => {}, error: () => {}}), 2);
    } finally {
      rmSync(results, {recursive: true, force: true});
    }
  });
});

test('CLI: capture keeps the exit code and records stdout and stderr in order', () => {
  const directory = mkdtempSync(join(tmpdir(), 'witness-capture-'));
  const originalWrite = process.stdout.write;
  try {
    const output = join(directory, 'nested', 'out.txt');
    const script = "process.stdout.write('one\\n'); process.stderr.write('two\\n'); process.stdout.write('three\\n'); process.exit(7)";
    process.stdout.write = () => true;
    const code = main(['capture', '--output', output, '--', process.execPath, '-e', script], {root: directory, log: () => {}, error: () => {}});
    process.stdout.write = originalWrite;
    assert.equal(code, 7);
    assert.equal(readFileSync(output, 'utf8'), 'one\ntwo\nthree\n');
  } finally {
    process.stdout.write = originalWrite;
    rmSync(directory, {recursive: true, force: true});
  }
});

test('CLI: clean removes earlier results only inside build/ directories', () => {
  const directory = mkdtempSync(join(tmpdir(), 'witness-clean-'));
  try {
    const stale = join(directory, 'app/build/test-results/TEST-Old.xml');
    mkdirSync(dirname(stale), {recursive: true});
    writeFileSync(stale, '<testsuite/>');
    const quiet = {root: directory, log: () => {}, error: () => {}};
    assert.equal(main(['clean', 'app/build/test-results'], quiet), 0);
    assert.equal(existsSync(stale), false);
    for (const path of ['app/src', '/tmp/build', 'app/build/../../x']) assert.equal(main(['clean', path], quiet), 2);
  } finally {
    rmSync(directory, {recursive: true, force: true});
  }
});
