#!/usr/bin/env node
// Only a complete Android run can satisfy the UI gate. Knip independently
// checks imports. Neither a missing JSX hit nor a missing flow proves deletion safe.
const {createHash} = require('node:crypto');
const {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} = require('node:fs');
const {basename, join, resolve} = require('node:path');
const {isDeepStrictEqual} = require('node:util');
const {captureNativeAppSources} = require('../builds/native-app-source-snapshot.cjs');

const root = resolve(__dirname, '../..');
const hash = data => createHash('sha256').update(data).digest('hex');
const digest = file => hash(readFileSync(file));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');

// Product-owner approvals in GOVERNANCE.md apply only to file coverage.
const approvedPaths = new Set([
  'src/components/AppLogsScreen.tsx',
  'src/components/ConnectRequiredScreen.tsx',
  'src/components/GlobalKeychainScreen.tsx',
  'src/components/KnownHostsScreen.tsx',
  'src/components/LicensesScreen.tsx',
]);

function appInputs(base) {
  const sources = captureNativeAppSources(base);
  sources['apps/saddle/App.tsx'] = digest(join(base, 'apps/saddle/App.tsx'));
  const inputs = Object.entries(sources).filter(([path]) =>
    !path.startsWith('apps/saddle/src/stories/') &&
    (!path.startsWith('tools/') || /^tools\/(?:governance\/e2e-jsx\.cjs|builds\/(?:build-android-e2e\.sh|sync-terminal-assets\.ts))$/.test(path)));
  return hash(JSON.stringify(inputs));
}

function harnessInputs(base) {
  const harness = 'tools/testing/keyboard_e2e';
  const files = readdirSync(join(base, harness), {recursive: true})
    .filter(path => /(?:^|\/)Dockerfile$|\.(py|sh|xml|java)$/.test(path))
    .map(path => harness + '/' + path);
  files.push('tools/testing/run-keyboard-e2e.py', 'tools/testing/android_emulator.py', 'tools/testing/xr-journeys.json');
  return Object.fromEntries(files.map(path => [path, digest(join(base, path))]));
}

function loadRun(base) {
  const dir = join(base, 'artifacts/keyboard-e2e');
  const manifest = join(dir, 'run.json');
  if (!existsSync(manifest)) throw Error('No complete Android E2E run. Build the E2E APK and run tools/testing/run-keyboard-e2e.py without -k.');
  const run = read(manifest);
  if (run.suite !== 'saddle-android-e2e-v1' || !/^saddle-e2e-(arm64-v8a|x86_64)\.apk$/.test(run.apk) ||
      !isDeepStrictEqual(run.inputs, harnessInputs(base))) throw Error('Wrong suite or stale E2E harness.');
  const apk = join(base, 'artifacts', run.apk);
  const stamp = read(apk + '.inputs');
  if (stamp.app !== appInputs(base) || stamp.sha256 !== run.sha256 || digest(apk) !== run.sha256) {
    throw Error('Stale app or APK. Rebuild the E2E APK and repeat the full suite.');
  }
  const cases = new Map();
  for (const [file, expected] of Object.entries(run.scenarios)) {
    const name = basename(file, '.ui.json');
    if (!/^shard-\d+\/\w+\.test_\w+\.ui\.json$/.test(file) || cases.has(name) || digest(join(dir, file)) !== expected) {
      throw Error('Invalid, duplicate or modified scenario ' + file);
    }
    const report = read(join(dir, file));
    if (![report.trace, report.rendered].every(entries => Array.isArray(entries) && entries.every(s => typeof s === 'string'))) {
      throw Error('Missing E2E evidence for ' + name);
    }
    cases.set(name, report);
  }
  if (!cases.size || cases.size !== run.count) throw Error('Incomplete Android suite.');
  if (![...cases.values()].some(report => report.rendered.includes('App.tsx'))) throw Error('No E2E render probe from App.tsx.');
  return cases;
}

// Intervening observations are fine. Every action and result must occur in
// order within the same test, even when one test takes several paths.
function progress(trace, steps) {
  let i = 0;
  for (const event of trace) {
    if (event === steps[i]) i++;
    if (i === steps.length) break;
  }
  return i;
}

function evaluate(cases, flows, files) {
  if (!Object.keys(flows).length || Array.isArray(flows)) throw Error('Missing flow inventory.');
  const scenarios = Object.fromEntries([...cases.keys()].map(name => [name, {covered: [], exclusive: []}]));
  const missing = [];
  for (const [flow, steps] of Object.entries(flows)) {
    if (!flow.trim() || !Array.isArray(steps) || !steps.every(s => typeof s === 'string' && s.trim()) ||
        !steps.some(s => /^(tap:|back$|type:|kill$|launch$|delete:)/.test(s)) ||
        !/^(see:|mode:|verified:).+/.test(steps.at(-1))) throw Error('Invalid flow ' + flow);
    const hits = [];
    let best = 0;
    let closest;
    for (const [name, report] of cases) {
      const matched = progress(report.trace, steps);
      if (matched === steps.length) {
        hits.push(name);
        scenarios[name].covered.push(flow);
      } else if (matched > best) {
        best = matched;
        closest = name;
      }
    }
    if (!hits.length) missing.push({flow, closest, matched: best, next: steps[best]});
    if (hits.length === 1) scenarios[hits[0]].exclusive.push(flow);
  }
  const rendered = new Set([...cases.values()].flatMap(report => report.rendered));
  const withoutHits = files.filter(file => !rendered.has(file));
  const approvedScreens = withoutHits.filter(file => approvedPaths.has(file));
  const unobserved = withoutHits.filter(file => !approvedPaths.has(file));
  const missingScreens = unobserved.filter(file => /(?:Screen|View)\.tsx$/.test(file));
  return {required: Object.keys(flows).length, missing, missingScreens, approvedScreens, unobserved, scenarios};
}

function main([command, apk, before]) {
  if (command === '--inputs') return console.log(appInputs(root));
  if (command === '--stamp') {
    if (before !== appInputs(root)) throw Error('App sources changed while building the E2E APK.');
    return write(apk + '.inputs', {app: before, sha256: digest(apk)});
  }
  if (command) throw Error('Unknown option ' + command);
  const output = join(root, 'artifacts/coverage/e2e/report.json');
  mkdirSync(join(root, 'artifacts/coverage/e2e'), {recursive: true});
  try {
    const files = readdirSync(join(root, 'apps/saddle/src'), {recursive: true})
      .filter(path => path.endsWith('.tsx') && !path.startsWith('stories/')).sort().map(path => 'src/' + path);
    const report = evaluate(loadRun(root), require('./check-herdr-api.cjs').check(), files);
    write(output, report);
    console.log('Android E2E covered %d/%d flows. %d screens counted as viewed by approval. %d TSX files unobserved. %s',
      report.required - report.missing.length, report.required, report.approvedScreens.length, report.unobserved.length, output);
    for (const gap of report.missing) console.error('Missing flow "%s" at %s', gap.flow, gap.next);
    for (const screen of report.missingScreens) console.error('Unobserved screen ' + screen);
    if (report.missing.length || report.missingScreens.length) process.exitCode = 1;
  } catch (error) {
    write(output, {unmeasured: error.message});
    throw error;
  }
}

module.exports = {appInputs, digest, evaluate, harnessInputs, loadRun};
if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
