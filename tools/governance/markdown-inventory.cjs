#!/usr/bin/env node
// The one tracked Markdown inventory shared by every Markdown check
// (markdownlint-cli2, mdformat, the local link checker and lychee), so they
// can never disagree about the file set. Hidden .agents/** and .github/** are
// included; third-party notices are excluded.
//
//   node tools/governance/markdown-inventory.cjs            # NUL-separated list
//   node tools/governance/markdown-inventory.cjs -- cmd ... # run cmd ... <files>
//
// With `--`, the files are appended to the command's argv (no shell, so paths
// with spaces or glob characters stay literal). Zero dependencies.
'use strict';

const {spawnSync} = require('node:child_process');
const {resolve} = require('node:path');

const ROOT = resolve(__dirname, '..', '..');
const PATHSPEC = ['*.md', ':!THIRD_PARTY_NOTICES.md', ':!licenses/**'];

/** Tracked Markdown files, repository-relative, in `git ls-files` order. */
function markdownInventory(root = ROOT) {
  const result = spawnSync('git', ['ls-files', '-z', '--', ...PATHSPEC], {cwd: root, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ls-files exited ${result.status}: ${result.stderr.toString()}`);
  return result.stdout.toString('utf8').split('\0').filter(Boolean);
}

function main(argv) {
  const files = markdownInventory();
  if (argv.length === 0) {
    process.stdout.write(files.map(file => `${file}\0`).join(''));
    return 0;
  }
  if (argv[0] !== '--' || argv.length < 2) {
    process.stderr.write('Usage: markdown-inventory.cjs [-- <command> [args...]]\n');
    return 2;
  }
  if (files.length === 0) {
    process.stderr.write('markdown-inventory: no tracked Markdown files\n');
    return 1;
  }
  const [command, ...args] = argv.slice(1);
  const result = spawnSync(command, [...args, ...files], {cwd: ROOT, stdio: 'inherit'});
  if (result.error) {
    process.stderr.write(`markdown-inventory: ${command}: ${result.error.message}\n`);
    return 1;
  }
  return result.status ?? 1;
}

module.exports = {PATHSPEC, markdownInventory};

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
