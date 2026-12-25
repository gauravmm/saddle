#!/usr/bin/env node
// Repository path hygiene over the index (`git ls-files -z`, the staged view).
// Zero dependencies. Rejects:
//
// - paths that collide on a case-insensitive file system (macOS, Windows) or
//   after Unicode NFC normalisation, including colliding directory prefixes;
// - tracked build artifacts and local secrets: *.apk, *.aab, *.pyc, files under
//   a `build/` or `__pycache__/` directory, `.env` / `.env.*` files (templates
//   ending in .example, .sample or .template are allowed), and *.keystore /
//   *.jks signing stores other than the Android debug keystore.
'use strict';

const {spawnSync} = require('node:child_process');
const {resolve} = require('node:path');

const ROOT = resolve(__dirname, '..', '..');

// The Android debug keystore is public by design (fixed `android` password).
const ALLOWED_KEYSTORES = new Set(['apps/saddle/android/app/debug.keystore']);

/** Why a single path must not be tracked, or null. */
function forbiddenReason(path) {
  const segments = path.split('/');
  const base = segments[segments.length - 1];
  const directories = segments.slice(0, -1);
  const lower = base.toLowerCase();
  if (directories.includes('build')) return 'build output (`build/` directory)';
  if (directories.includes('__pycache__') || lower.endsWith('.pyc')) return 'Python bytecode';
  if (lower.endsWith('.apk') || lower.endsWith('.aab')) return 'Android package artifact';
  if ((lower === '.env' || lower.startsWith('.env.')) && !/\.(example|sample|template)$/.test(lower)) return 'environment file (may hold secrets)';
  if ((lower.endsWith('.keystore') || lower.endsWith('.jks') || lower.endsWith('.p12') || lower.endsWith('.dpapi') || lower.endsWith('-keystore.properties')) && !ALLOWED_KEYSTORES.has(path)) return 'signing keystore';
  return null;
}

/**
 * Paths (and directory prefixes) that differ but map to the same key under
 * `normalise`. Returns [[first, second], ...].
 */
function collisions(paths, normalise) {
  const seen = new Map();
  const found = [];
  const reported = new Set();
  for (const path of paths) {
    const segments = path.split('/');
    for (let length = 1; length <= segments.length; length += 1) {
      const prefix = segments.slice(0, length).join('/');
      const key = normalise(prefix);
      const previous = seen.get(key);
      if (previous === undefined) seen.set(key, prefix);
      else if (previous !== prefix && !reported.has(key)) {
        reported.add(key);
        found.push([previous, prefix]);
      }
    }
  }
  return found;
}

function check(paths) {
  const problems = [];
  for (const path of paths) {
    const reason = forbiddenReason(path);
    if (reason) problems.push(`${path}: tracked ${reason}`);
  }
  for (const [a, b] of collisions(paths, path => path.normalize('NFC'))) problems.push(`${a} <-> ${b}: paths collide after Unicode NFC normalisation`);
  for (const [a, b] of collisions(paths, path => path.normalize('NFC').toLowerCase())) {
    if (a.normalize('NFC') !== b.normalize('NFC')) problems.push(`${a} <-> ${b}: paths collide on a case-insensitive file system`);
  }
  return problems;
}

function trackedPaths(root) {
  // core.quotePath is irrelevant with -z; decode as UTF-8 without normalising.
  const result = spawnSync('git', ['ls-files', '-z'], {cwd: root, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024});
  if (result.status !== 0) throw new Error(`git ls-files failed: ${result.stderr}`);
  return result.stdout.toString('utf8').split('\0').filter(Boolean);
}

function main() {
  const paths = trackedPaths(ROOT);
  const problems = check(paths);
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  process.stdout.write(`paths-and-artifacts: ${paths.length} tracked paths, ${problems.length} problem(s)\n`);
  return problems.length === 0 ? 0 : 1;
}

module.exports = {ALLOWED_KEYSTORES, check, collisions, forbiddenReason, trackedPaths};

if (require.main === module) {
  process.exitCode = main();
}
