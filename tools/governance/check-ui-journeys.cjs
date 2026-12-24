#!/usr/bin/env node
// `ui-journeys` gate: a push that changes the app's UI needs its journey frames
// recorded and reviewed first. Zero dependencies, offline.
//
// Usage: node tools/governance/check-ui-journeys.cjs           run the check
//        node tools/governance/check-ui-journeys.cjs --hash    print the Android UI hashes
//        node tools/governance/check-ui-journeys.cjs --hash-ios  print the iOS UI hashes
//
// The recorder stamps each Android size with the working tree's UI hash
// when its frames match the baseline or are accepted. For a UI change,
// both stamps must match the pushed revision. CI has no mobile emulators.
'use strict';

const {spawnSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {existsSync, readFileSync} = require('node:fs');
const {join, resolve} = require('node:path');

const {globToRegExp} = require('./classify-change.cjs');

const ROOT = resolve(__dirname, '..', '..');
const STAMP = 'artifacts/journeys/reviewed.json';
const UNFOLDED_STAMP = 'artifacts/journeys-android-unfolded/reviewed.json';

// Recorded from the definitions alone, so a change here needs no new APK.
const FLOWS = 'tools/testing/xr-journeys.json';
const UNFOLDED_FLOWS = 'tools/testing/android_unfolded.py';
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
  UNFOLDED_FLOWS,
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
  return {inputs: digest(entries), app: digest(entries.filter(([path]) => path !== FLOWS && path !== UNFOLDED_FLOWS && !path.startsWith('tools/testing/ios_')))};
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

function readStamp(root, file) {
  try {
    return JSON.parse(readFileSync(join(root, file), 'utf8')).inputs;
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
  const needed = [STAMP, UNFOLDED_STAMP].filter(file => readStamp(root, file) !== pushed);
  if (!needed.length) return {ok: true, message: 'reviewed the regular and unfolded Android frames for these UI inputs'};
  return {
    ok: false,
    message: `Missing or stale Android journey reviews for the pushed UI: ${needed.join(', ')}. Run:

  tools/builds/build-android-journeys.sh
  SADDLE_E2E_HOST=HOST python3 tools/testing/record-android-journeys.py --compare
  SADDLE_E2E_HOST=HOST python3 tools/testing/record-android-journeys.py --android-unfolded --compare

Review each changed frame before accepting that display with --accept. See docs/e2e-remote-host.md.`,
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

module.exports = {STAMP, UNFOLDED_STAMP, check, hashCommit, hashWorkingTree, isUiInput};

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
