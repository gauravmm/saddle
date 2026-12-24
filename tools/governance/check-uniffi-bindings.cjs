#!/usr/bin/env node
// Regenerate the four tracked UniFFI binding files for the whip_ssh crate in a
// temporary directory and require them to match the checked-in copies byte for
// byte. The tracked files are never written.
//
// The generator is the pinned npm package uniffi-bindgen-react-native. Its
// published tarball has no Cargo.lock, so the CLI is built --locked against
// packages/react-native-saddle-ssh/ubrn-cli.Cargo.lock in a copy of the package
// under rust/target/ubrn-cli/. Generation is host release build of
// saddle-ssh, `ubrn generate jsi bindings --library`, then
// tools/builds/instrument-terminal-bindings.ts. Formatting is pinned rather than
// environmental: --no-format, then the repo's Prettier over the TypeScript
// only (the tracked C++ is not clang-formatted). rust/build-android.sh and
// rust/build-ios.sh write the tracked files through tools/builds/write-uniffi-bindings.cjs,
// which runs this same `generate`, so a build and this check cannot disagree.
//
// Usage: node tools/governance/check-uniffi-bindings.cjs [--keep]
//   --keep  leave the temporary generation directory in place and print it.
// Exit 0 when identical, 1 on any difference, 2 when a required tool is
// missing or not at its pinned version.
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const rustDirectory = path.join(root, 'rust');
const moduleDirectory = path.join(root, 'packages/react-native-saddle-ssh');
const generatorPackage = path.join(root, 'node_modules/uniffi-bindgen-react-native');
const generatorLock = path.join(moduleDirectory, 'ubrn-cli.Cargo.lock');
const generatorCache = path.join(rustDirectory, 'target/ubrn-cli');
const prettier = path.join(root, 'node_modules/prettier/bin/prettier.cjs');
// The complete binding set; android/build.gradle declares the same four.
const BINDINGS = [
  { kind: 'ts', name: 'whip_ssh.ts', tracked: 'src/generated/whip_ssh.ts' },
  { kind: 'ts', name: 'whip_ssh-ffi.ts', tracked: 'src/generated/whip_ssh-ffi.ts' },
  { kind: 'cpp', name: 'whip_ssh.cpp', tracked: 'cpp/generated/whip_ssh.cpp' },
  { kind: 'cpp', name: 'whip_ssh.hpp', tracked: 'cpp/generated/whip_ssh.hpp' },
];

class MissingTool extends Error {}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options });
  if (result.error && result.error.code === 'ENOENT') throw new MissingTool(`\`${command}\` not found on PATH`);
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${[command, ...args].join(' ')} exited ${result.status ?? result.signal}`);
  }
  return result;
}

function lockedVersion(name) {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const entry = lock.packages && lock.packages[`node_modules/${name}`];
  if (!entry || !entry.version) throw new Error(`package-lock.json does not pin ${name}`);
  return entry.version;
}

function requirePinned(name, directory) {
  const pinned = lockedVersion(name);
  const manifest = path.join(directory, 'package.json');
  if (!fs.existsSync(manifest)) throw new MissingTool(`${name}@${pinned} is not installed; run \`npm ci\``);
  const installed = JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
  if (installed !== pinned) {
    throw new MissingTool(`${name} is ${installed} in node_modules but package-lock.json pins ${pinned}; run \`npm ci\``);
  }
  return pinned;
}

/** Build the pinned ubrn CLI from a cached copy of the npm package; returns the binary path. */
function buildGenerator() {
  const version = requirePinned('uniffi-bindgen-react-native', generatorPackage);
  const declared = require(path.join(moduleDirectory, 'package.json')).dependencies['uniffi-bindgen-react-native'];
  if (declared !== version) {
    throw new Error(`react-native-saddle-ssh declares uniffi-bindgen-react-native ${declared}, package-lock.json pins ${version}`);
  }
  const workspace = path.join(generatorCache, 'workspace');
  // Timestamps are preserved so an unchanged package does not rebuild.
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.cpSync(generatorPackage, workspace, {
    recursive: true,
    preserveTimestamps: true,
    filter: source => path.basename(source) !== 'node_modules' && path.basename(source) !== 'target',
  });
  fs.copyFileSync(generatorLock, path.join(workspace, 'Cargo.lock'));
  const target = path.join(generatorCache, 'target');
  console.log(`Building uniffi-bindgen-react-native ${version} (--locked)`);
  try {
    // Run from the repo root so rustup applies the repo's rust-toolchain.toml,
    // as rust/build-android.sh does when it invokes ubrn from rust/.
    run('cargo', ['build', '--quiet', '--locked', '--release', '--manifest-path', path.join(workspace, 'Cargo.toml'),
      '-p', 'uniffi-bindgen-react-native', '--bin', 'uniffi-bindgen-react-native'],
    { cwd: root, env: { ...process.env, CARGO_TARGET_DIR: target } });
  } catch (error) {
    if (error instanceof MissingTool) throw error;
    throw new MissingTool(`could not build the pinned uniffi-bindgen-react-native ${version}: ${error.message}`);
  }
  return path.join(target, 'release/uniffi-bindgen-react-native');
}

function buildLibrary() {
  console.log('Building saddle-ssh (host, release) for binding metadata');
  run('cargo', ['build', '--quiet', '--locked', '--release', '--manifest-path', path.join(rustDirectory, 'Cargo.toml'), '-p', 'saddle-ssh'], { cwd: root });
  const targetDirectory = process.env.CARGO_TARGET_DIR ? path.resolve(root, process.env.CARGO_TARGET_DIR) : path.join(rustDirectory, 'target');
  const library = path.join(targetDirectory, 'release/libwhip_ssh.a');
  if (!fs.existsSync(library)) throw new Error(`cargo did not produce ${path.relative(root, library)}`);
  return library;
}

/** Run the repo's instrumentation script against a mirrored tree inside `scratch`. */
function instrument(scratch, cpp) {
  const mirror = path.join(scratch, 'mirror');
  const mirroredCpp = path.join(mirror, 'packages/react-native-saddle-ssh/cpp/generated/whip_ssh.cpp');
  fs.mkdirSync(path.dirname(mirroredCpp), { recursive: true });
  fs.mkdirSync(path.join(mirror, 'tools/builds'), { recursive: true });
  // The script resolves its target relative to its own location.
  fs.copyFileSync(path.join(root, 'tools/builds/instrument-terminal-bindings.ts'), path.join(mirror, 'tools/builds/instrument-terminal-bindings.ts'));
  fs.copyFileSync(path.join(cpp, 'whip_ssh.cpp'), mirroredCpp);
  run(process.execPath, [path.join(mirror, 'tools/builds/instrument-terminal-bindings.ts')], { cwd: mirror });
  fs.copyFileSync(mirroredCpp, path.join(cpp, 'whip_ssh.cpp'));
}

/** Generate the four bindings into `scratch`; `library` defaults to a host release build. */
function generate(scratch, library) {
  requirePinned('prettier', path.join(root, 'node_modules/prettier'));
  const generator = buildGenerator();
  if (library === undefined) library = buildLibrary();
  const ts = path.join(scratch, 'ts');
  const cpp = path.join(scratch, 'cpp');
  fs.mkdirSync(ts);
  fs.mkdirSync(cpp);
  run(generator, ['generate', 'jsi', 'bindings', '--library', '--no-format', '--ts-dir', ts, '--cpp-dir', cpp, library], { cwd: rustDirectory });
  run(process.execPath, [prettier, '--config', path.join(root, '.prettierrc.js'), '--no-editorconfig', '--log-level', 'warn', '--write', '*.ts'], { cwd: ts });
  instrument(scratch, cpp);
  return { ts, cpp };
}

function firstDifference(expected, actual) {
  const limit = Math.min(expected.length, actual.length);
  let offset = 0;
  while (offset < limit && expected[offset] === actual[offset]) offset += 1;
  const line = expected.subarray(0, offset).toString('utf8').split('\n').length;
  const lineAt = buffer => buffer.toString('utf8').split('\n')[line - 1] ?? '<end of file>';
  return { offset, line, tracked: lineAt(expected).trim(), fresh: lineAt(actual).trim() };
}

function differingLines(expected, actual) {
  const a = expected.toString('utf8').split('\n');
  const b = actual.toString('utf8').split('\n');
  let count = Math.abs(a.length - b.length);
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) if (a[index] !== b[index]) count += 1;
  return count;
}

function compare(output) {
  const problems = [];
  for (const kind of ['ts', 'cpp']) {
    const expected = BINDINGS.filter(binding => binding.kind === kind).map(binding => binding.name).sort();
    const produced = fs.readdirSync(output[kind]).sort();
    for (const name of produced) if (!expected.includes(name)) problems.push(`${kind}/${name}: generated but not tracked as a binding`);
    const trackedDirectory = path.dirname(path.join(moduleDirectory, BINDINGS.find(binding => binding.kind === kind).tracked));
    for (const name of fs.readdirSync(trackedDirectory)) {
      if (!expected.includes(name)) problems.push(`${path.relative(root, path.join(trackedDirectory, name))}: present beside the bindings but not generated`);
    }
  }
  for (const binding of BINDINGS) {
    const label = path.relative(root, path.join(moduleDirectory, binding.tracked));
    const freshPath = path.join(output[binding.kind], binding.name);
    const trackedPath = path.join(moduleDirectory, binding.tracked);
    if (!fs.existsSync(freshPath)) { problems.push(`${label}: the generator did not produce ${binding.name}`); continue; }
    if (!fs.existsSync(trackedPath)) { problems.push(`${label}: missing from the tree`); continue; }
    const tracked = fs.readFileSync(trackedPath);
    const fresh = fs.readFileSync(freshPath);
    if (tracked.equals(fresh)) { console.log(`  identical  ${label}`); continue; }
    const difference = firstDifference(tracked, fresh);
    problems.push(`${label}: differs from a fresh generation (${tracked.length} vs ${fresh.length} bytes, ~${differingLines(tracked, fresh)} line(s)); first at line ${difference.line}, byte ${difference.offset}\n      tracked: ${difference.tracked}\n      fresh:   ${difference.fresh}`);
  }
  return problems;
}

function main(argv) {
  const keep = argv.includes('--keep');
  const unknown = argv.filter(argument => argument !== '--keep');
  if (unknown.length) { console.error(`Unknown argument(s): ${unknown.join(' ')}\nUsage: node tools/governance/check-uniffi-bindings.cjs [--keep]`); return 2; }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'whip-uniffi-bindings-'));
  try {
    const problems = compare(generate(scratch));
    if (problems.length) {
      console.error(`UniFFI bindings: ${problems.length} problem(s); regenerate with the pinned generator (node tools/builds/write-uniffi-bindings.cjs, or rust/build-android.sh) and commit the result:`);
      for (const problem of problems) console.error(`  ${problem}`);
      return 1;
    }
    console.log(`UniFFI bindings: all ${BINDINGS.length} tracked files match a fresh generation.`);
    return 0;
  } catch (error) {
    if (error instanceof MissingTool) { console.error(`UniFFI bindings: MISSING TOOL: ${error.message}`); return 2; }
    console.error(`UniFFI bindings: ${error.message}`);
    return 1;
  } finally {
    if (keep) console.log(`Generated output kept in ${scratch}`);
    else fs.rmSync(scratch, { recursive: true, force: true });
  }
}

module.exports = { BINDINGS, MissingTool, generate, moduleDirectory };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
