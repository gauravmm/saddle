#!/usr/bin/env node
// `ui-journeys` gate: a push that changes the app's UI needs its journey frames
// recorded and reviewed first. Zero dependencies, offline.
//
// Usage: node tools/governance/check-ui-journeys.cjs           run the check
//        node tools/governance/check-ui-journeys.cjs --hash    print the Android UI hashes
//        node tools/governance/check-ui-journeys.cjs --hash-ios  print the iOS UI hashes
//
// tools/testing/record-android-journeys.py writes STAMP, holding the UI hash of the
// recorded working tree, when the frames match the baseline or are accepted.
// The check passes when the pushed commits change no UI input, or when STAMP
// matches the UI inputs being pushed. CI has no emulator, baseline or stamp, so
// there the check does not apply.
'use strict';

const {spawnSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {existsSync, readFileSync} = require('node:fs');
const {join, resolve} = require('node:path');

const {globToRegExp} = require('./classify-change.cjs');

const ROOT = resolve(__dirname, '..', '..');
const STAMP = 'artifacts/journeys/reviewed.json';

// Recorded from the definitions alone, so a change here needs no new APK.
const FLOWS = 'tools/testing/xr-journeys.json';
const UI_INPUTS = [
  FLOWS,
  'apps/saddle/src/**',
  'apps/saddle/index.journeys.js',
  'apps/saddle/global.css',
  'apps/saddle/tailwind.config.js',
  'packages/expo-saddle-terminal-input/src/**',
  'packages/webview-assets/**',
];
const NOT_UI = ['**/__tests__/**', '**/*.test.*'];

const included = [
  ...UI_INPUTS,
  'apps/saddle/android/app/src/androidTest/**/JourneyRecorder.kt',
  'packages/{expo-saddle-terminal-input,saddle-native-spinner}/android/src/main/**',
].map(globToRegExp);
const iosIncluded = [
  ...UI_INPUTS,
  'apps/saddle/ios/HerdR/**',
  'packages/*/ios/**',
  'tools/builds/sync-terminal-assets.ts',
  'tools/testing/ios_driver/**',
  'tools/testing/ios_driver.py',
  'tools/testing/ios_journeys.py',
].map(globToRegExp);
const excluded = NOT_UI.map(globToRegExp);

function isUiInput(path, ios = false) {
  return (ios ? iosIncluded : included).some(glob => glob.test(path)) && !excluded.some(glob => glob.test(path));
}

function git(root, args, input) {
  const result = spawnSync('git', args, {cwd: root, encoding: 'utf8', input, maxBuffer: 256 * 1024 * 1024});
  if (result.error) throw new Error(`git ${args[0]}: ${result.error.message}`);
  return result;
}

function gitOutput(root, args, input) {
  const result = git(root, args, input);
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

/** One hash over [path, blob ID] pairs. */
function digest(entries) {
  const hash = createHash('sha256');
  for (const [path, blob] of [...entries].sort(([a], [b]) => (a < b ? -1 : 1))) hash.update(`${path}\0${blob}\n`);
  return hash.digest('hex');
}

/** UI hash of a commit. */
function hashCommit(root, revision) {
  const entries = [];
  for (const line of gitOutput(root, ['ls-tree', '-r', '-z', revision]).split('\0').filter(Boolean)) {
    const [, blob, path] = /^\d+ \w+ (\w+)\t(.*)$/s.exec(line);
    if (isUiInput(path)) entries.push([path, blob]);
  }
  return digest(entries);
}

/**
 * UI hashes of the working tree, equal to hashCommit once it is committed. New
 * files count before they are added. `app` leaves out what needs no new APK.
 */
function hashWorkingTree(root, ios = false) {
  const listed = gitOutput(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).split('\0');
  const paths = [...new Set(listed)].filter(path => path && isUiInput(path, ios) && existsSync(join(root, path)));
  const blobs = paths.length === 0 ? [] : gitOutput(root, ['hash-object', '--stdin-paths'], `${paths.join('\n')}\n`).trim().split('\n');
  const entries = paths.map((path, index) => [path, blobs[index]]);
  return {inputs: digest(entries), app: digest(entries.filter(([path]) => path !== FLOWS && !path.startsWith('tools/testing/ios_')))};
}

/**
 * The pushed range. pre-commit names it in its pre-push hook; otherwise it is
 * what HEAD adds to its upstream branch, or to main without one. `base` is null
 * when there is nothing to compare with.
 */
function pushedRange(root, env) {
  const head = env.PRE_COMMIT_TO_REF || 'HEAD';
  const candidates = env.PRE_COMMIT_FROM_REF ? [env.PRE_COMMIT_FROM_REF] : ['@{upstream}', 'origin/main', 'main'];
  for (const candidate of candidates) {
    const result = git(root, ['merge-base', candidate, head]);
    if (result.status === 0) return {base: result.stdout.trim(), head};
  }
  return {base: null, head};
}

function readStamp(root) {
  try {
    return JSON.parse(readFileSync(join(root, STAMP), 'utf8')).inputs;
  } catch {
    return undefined; // Missing or damaged: record again.
  }
}

/** Returns {ok, message}. */
function check(root, env) {
  if (env.CI === 'true' || env.GITHUB_ACTIONS === 'true') return {ok: true, message: 'not applicable in CI: the frames are recorded and reviewed before the push'};
  const {base, head} = pushedRange(root, env);
  const pushed = hashCommit(root, head);
  if (base && hashCommit(root, base) === pushed) return {ok: true, message: 'the pushed commits change no UI input'};
  if (readStamp(root) === pushed) return {ok: true, message: 'the frames of these UI inputs were recorded and reviewed'};
  return {
    ok: false,
    message: `the pushed commits change the UI, and its journey frames have not been recorded and reviewed. Run:

  tools/builds/build-android-journeys.sh && SADDLE_E2E_HOST=HOST python3 tools/testing/record-android-journeys.py --compare

Look at the changed frames in artifacts/journeys-diff/index.html, fix the unexpected ones, accept the intended ones with \`python3 tools/testing/record-android-journeys.py --accept\`, and list the accepted frames in the hand-off report. See docs/e2e-remote-host.md.`,
  };
}

function main(argv, root = ROOT, env = process.env) {
  if (argv.length === 1 && ['--hash', '--hash-ios'].includes(argv[0])) {
    process.stdout.write(`${JSON.stringify(hashWorkingTree(root, argv[0] === '--hash-ios'))}\n`);
    return 0;
  }
  if (argv.length > 0) {
    process.stderr.write('Usage: check-ui-journeys.cjs [--hash|--hash-ios]\n');
    return 2;
  }
  const {ok, message} = check(root, env);
  (ok ? process.stdout : process.stderr).write(`ui-journeys: ${message}\n`);
  return ok ? 0 : 1;
}

module.exports = {STAMP, check, hashCommit, hashWorkingTree, isUiInput};

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
