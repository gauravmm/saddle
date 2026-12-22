#!/usr/bin/env node
// Protected-witness inventory check (GOVERNANCE.md section 3). Zero
// dependencies. The reviewed inventories in tools/governance/inventories/
// {push,ci,release}.json name the load-bearing tests for each stage; stages
// are cumulative, as in tools/governance/catalog.json. Given machine-readable
// results, `verify` fails when an inventoried witness is missing, appears a
// different number of times than inventoried, or did not pass (failed,
// skipped, todo, pending, ignored, declared test.failing, or retried).
//
// Results it reads:
//   jest    Jest --json output (`--jest`). Also requires numPendingTests and
//           numTodoTests to be 0 across the whole run.
//   rust    libtest output of `cargo test` with stdout and stderr merged
//           (`--rust-libtest`, mapped to nextest binary IDs through cargo
//           metadata), or cargo-nextest JUnit XML (`--rust-junit`). A Rust
//           test may be #[ignore]d only if it is not an automated witness.
//   kotlin  Gradle JUnit XML directories (`--kotlin-junit`, repeatable).
//   python  JSON from tools/governance/unittest_results.py (`--python`).
// A kind with no results supplied is reported as not verified by this run;
// each CI job verifies the kinds it runs.
//
// Entries marked "manual": true (device or live-service tests that no
// automated stage runs) are not run here. They must still resolve: Rust
// manual entries against `cargo test -- --list` output (`--rust-list`),
// Kotlin manual entries against the androidTest/test sources.
//
// Helper subcommands keep catalog steps free of shell syntax:
//   capture --output <file> -- <command...>   run a command, write its
//       stdout and stderr (in order) to <file>, echo it, keep its exit code.
//   clean <dir...>   delete earlier results (only paths inside a build/
//       directory) so `verify` can never read reports a failed build left.
//   run-jest (--stage <stage> | --all) --output <file> [-- <jest args>]
//       run Jest with --ci --json over the stage's witness files, or the
//       whole suite.
'use strict';

const {spawnSync} = require('node:child_process');
const {closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync} = require('node:fs');
const {basename, dirname, isAbsolute, join, relative, resolve, sep} = require('node:path');

const ROOT = resolve(__dirname, '..', '..');
const INVENTORY_DIR = join(__dirname, 'inventories');
const STAGES = JSON.parse(readFileSync(join(__dirname, 'catalog.json'), 'utf8')).stages;
// commit runs no tests, so it has no inventory; every later stage must have one.
const INVENTORY_STAGES = STAGES.filter(stage => stage !== 'commit');
const JEST_CONFIG = 'apps/saddle/jest.config.js';

class UsageError extends Error {}
class InputError extends Error {}

// ---------------------------------------------------------------------------
// Inventories

const KIND_FIELDS = {
  jest: {required: ['file', 'name'], optional: []},
  rust: {required: ['crate', 'test'], optional: ['target']},
  kotlin: {required: ['class', 'method'], optional: []},
  python: {required: ['id'], optional: []},
};
const COMMON_REQUIRED = ['kind', 'guards'];
const COMMON_OPTIONAL = ['count', 'manual', 'reason'];
const MANUAL_KINDS = new Set(['rust', 'kotlin']);

/** The identifier a witness and a result share. */
function witnessKey(entry) {
  switch (entry.kind) {
    case 'jest':
      return `${entry.file} :: ${entry.name}`;
    case 'rust':
      return `${entry.target ? `${entry.crate}::${entry.target}` : entry.crate} ${entry.test}`;
    case 'kotlin':
      return `${entry.class}#${entry.method}`;
    case 'python':
      return entry.id;
    default:
      throw new Error(`unknown kind ${entry.kind}`);
  }
}

/** Strictly validate one inventory file so malformed entries fail closed. */
function validateInventory(inventory, label) {
  const fail = message => {
    throw new InputError(`${label}: ${message}`);
  };
  if (!inventory || typeof inventory !== 'object' || Array.isArray(inventory)) fail('must be a JSON object');
  for (const key of Object.keys(inventory)) if (!['description', 'witnesses'].includes(key)) fail(`unknown top-level field \`${key}\``);
  if (typeof inventory.description !== 'string' || !inventory.description.trim()) fail('missing description');
  if (!Array.isArray(inventory.witnesses)) fail('`witnesses` must be an array');
  inventory.witnesses.forEach((entry, index) => {
    const where = `witness ${index + 1}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) fail(`${where}: must be an object`);
    const fields = KIND_FIELDS[entry.kind];
    if (!fields) fail(`${where}: kind must be one of ${Object.keys(KIND_FIELDS).join(', ')}`);
    const allowed = new Set([...COMMON_REQUIRED, ...COMMON_OPTIONAL, ...fields.required, ...fields.optional]);
    for (const key of Object.keys(entry)) if (!allowed.has(key)) fail(`${where}: unknown field \`${key}\` for kind ${entry.kind}`);
    const strings = ['guards', ...fields.required, ...fields.optional.filter(key => key in entry)];
    for (const key of strings) {
      if (typeof entry[key] !== 'string' || !entry[key].trim()) fail(`${where}: \`${key}\` must be a non-empty string`);
      if (/[\r\n]/.test(entry[key])) fail(`${where}: \`${key}\` must be one line`);
    }
    if (entry.kind === 'jest' && (isAbsolute(entry.file) || entry.file.includes('\\') || entry.file.split('/').includes('..'))) {
      fail(`${where}: jest \`file\` must be a repository-relative POSIX path`);
    }
    if ('count' in entry && !(Number.isInteger(entry.count) && entry.count >= 2)) fail(`${where}: \`count\` must be an integer >= 2 (omit it for 1)`);
    if ('manual' in entry && entry.manual !== true) fail(`${where}: \`manual\` may only be true`);
    if (entry.manual) {
      if (!MANUAL_KINDS.has(entry.kind)) fail(`${where}: only ${[...MANUAL_KINDS].join(' and ')} witnesses may be manual`);
      if (typeof entry.reason !== 'string' || !entry.reason.trim()) fail(`${where}: a manual witness needs a \`reason\``);
    } else if ('reason' in entry) fail(`${where}: \`reason\` is only for manual witnesses`);
  });
  return inventory;
}

/** Load the inventories for every stage up to `stage`, rejecting duplicates. */
function loadInventories(stage, directory = INVENTORY_DIR) {
  const limit = STAGES.indexOf(stage);
  if (limit < 0) throw new UsageError(`unknown stage \`${stage}\` (expected one of: ${STAGES.join(', ')})`);
  const witnesses = [];
  const seen = new Map();
  for (const name of STAGES.slice(0, limit + 1).filter(earlier => INVENTORY_STAGES.includes(earlier))) {
    const path = join(directory, `${name}.json`);
    if (!existsSync(path)) throw new InputError(`missing inventory ${relative(ROOT, path)}`);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      throw new InputError(`${relative(ROOT, path)}: ${error.message}`);
    }
    validateInventory(parsed, `${name}.json`);
    for (const entry of parsed.witnesses) {
      const key = witnessKey(entry);
      if (seen.has(key)) throw new InputError(`${name}.json: duplicate witness ${key} (also in ${seen.get(key)}.json)`);
      seen.set(key, name);
      witnesses.push({...entry, stage: name, key});
    }
  }
  return witnesses;
}

// ---------------------------------------------------------------------------
// Result parsers. Each returns {cases: [{key, status, detail?}], problems: []}
// where status is 'passed' or a word describing why it did not pass.

function toPosix(path) {
  return path.split(sep).join('/');
}

function parseJestJson(report, root = ROOT) {
  if (!report || !Array.isArray(report.testResults)) throw new InputError('Jest results: not Jest --json output (no testResults)');
  const problems = [];
  for (const field of ['numPendingTests', 'numTodoTests']) {
    if (typeof report[field] !== 'number') throw new InputError(`Jest results: missing ${field}`);
    if (report[field] !== 0) problems.push(`Jest run has ${field} = ${report[field]} (must be 0)`);
  }
  if (report.wasInterrupted) problems.push('Jest run was interrupted');
  const cases = [];
  for (const suite of report.testResults) {
    const file = toPosix(relative(root, suite.name));
    for (const assertion of suite.assertionResults || []) {
      let status = assertion.status === 'passed' ? 'passed' : assertion.status;
      if (status === 'passed' && assertion.failing) status = 'declared test.failing';
      else if (status === 'passed' && ((assertion.invocations || 1) > 1 || (assertion.retryReasons || []).length > 0)) status = 'passed only after a retry';
      if (['pending', 'skipped', 'todo', 'disabled', 'focused'].includes(assertion.status)) {
        problems.push(`Jest ${assertion.status}: ${file} :: ${assertion.fullName}`);
      }
      cases.push({key: `${file} :: ${assertion.fullName}`, status});
    }
  }
  return {cases, problems};
}

const XML_ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};

function decodeXml(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (whole, name) => {
    if (name[0] === '#') return String.fromCodePoint(name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10));
    if (!(name in XML_ENTITIES)) throw new InputError(`JUnit XML: unknown entity ${whole}`);
    return XML_ENTITIES[name];
  });
}

function xmlAttributes(text) {
  const attributes = {};
  for (const match of text.matchAll(/([\w:.-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    attributes[match[1]] = decodeXml(match[3] ?? match[4]);
  }
  return attributes;
}

/**
 * Parse <testcase> elements from JUnit XML (Gradle or cargo-nextest). A case
 * passes only if it has no <failure>, <error>, <skipped>, or nextest
 * <flakyFailure>/<rerunFailure> child: a witness must pass on its first run.
 */
function parseJunitXml(text, label) {
  const stripped = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  if (!/<testsuites?\b/.test(stripped)) throw new InputError(`${label}: no <testsuite> element`);
  const cases = [];
  for (const match of stripped.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attributes = xmlAttributes(match[1]);
    if (attributes.name === undefined || attributes.classname === undefined) throw new InputError(`${label}: <testcase> without name and classname`);
    const body = match[3] || '';
    let status = 'passed';
    if (/<(failure|error)\b/.test(body)) status = 'failed';
    else if (/<skipped\b/.test(body)) status = 'skipped';
    else if (/<(flakyFailure|flakyError|rerunFailure|rerunError)\b/.test(body)) status = 'passed only after a retry';
    cases.push({classname: attributes.classname, name: attributes.name, status});
  }
  return cases;
}

function readKotlinJunit(directories) {
  const cases = [];
  for (const directory of directories) {
    if (!existsSync(directory) || !statSync(directory).isDirectory()) throw new InputError(`JUnit directory ${directory} does not exist`);
    const files = readdirSync(directory).filter(name => name.endsWith('.xml')).sort();
    if (files.length === 0) throw new InputError(`JUnit directory ${directory} has no XML reports`);
    for (const file of files) {
      for (const testcase of parseJunitXml(readFileSync(join(directory, file), 'utf8'), join(directory, file))) {
        cases.push({key: `${testcase.classname}#${testcase.name}`, status: testcase.status});
      }
    }
  }
  return {cases, problems: []};
}

function readNextestJunit(path) {
  // nextest: <testcase classname="<binary-id>" name="<test path>">.
  const cases = parseJunitXml(readFileSync(path, 'utf8'), path).map(testcase => ({key: `${testcase.classname} ${testcase.name}`, status: testcase.status}));
  return {cases, problems: []};
}

const LIB_KINDS = new Set(['lib', 'rlib', 'dylib', 'cdylib', 'staticlib', 'proc-macro']);

/** cargo-nextest binary ID for a cargo metadata target. */
function binaryId(packageName, target) {
  if (target.kind.some(kind => LIB_KINDS.has(kind))) return packageName;
  if (target.kind.includes('test')) return `${packageName}::${target.name}`;
  const kind = target.kind[0];
  return `${packageName}::${kind}/${target.name}`;
}

/** Map a libtest `Running <src> (<binary>)` line to a nextest binary ID. */
function resolveBinary(metadata, source, binaryPath) {
  const binaryName = basename(binaryPath).replace(/-[0-9a-f]{8,}(\.exe)?$/, '');
  const matches = [];
  for (const pkg of metadata.packages || []) {
    const packageRoot = dirname(pkg.manifest_path);
    for (const target of pkg.targets || []) {
      if (target.name.replace(/-/g, '_') !== binaryName) continue;
      if (toPosix(relative(packageRoot, target.src_path)) !== source) continue;
      matches.push(binaryId(pkg.name, target));
    }
  }
  if (matches.length !== 1) {
    throw new InputError(`cannot map test binary ${binaryName} (${source}) to exactly one cargo target (found ${matches.length})`);
  }
  return matches[0];
}

const RUNNING = /^\s*Running (?:unittests )?(\S+) \((.+)\)\s*$/;
const DOC_TESTS = /^\s*Doc-tests \S+\s*$/;
const LIBTEST_RESULT = /^test (\S+) \.\.\. (ok|FAILED|ignored(?:, .*)?|bench)\s*$/;
const LIBTEST_LISTED = /^(\S+): (test|bench)$/;

/**
 * Parse `cargo test` output (stdout and stderr merged in order). Doc tests are
 * not witnesses and are skipped. With `listing`, parse `cargo test -- --list`.
 */
function parseLibtest(text, metadata, {listing = false} = {}) {
  const cases = [];
  const ignored = [];
  let binary = null;
  let binaries = 0;
  for (const line of text.split(/\r?\n/)) {
    const running = RUNNING.exec(line);
    if (running) {
      binary = resolveBinary(metadata, running[1], running[2]);
      binaries += 1;
      continue;
    }
    if (DOC_TESTS.test(line)) {
      binary = null;
      continue;
    }
    if (binary === null) continue;
    if (listing) {
      const listed = LIBTEST_LISTED.exec(line);
      if (listed && listed[2] === 'test') cases.push({key: `${binary} ${listed[1]}`, status: 'listed'});
      continue;
    }
    const result = LIBTEST_RESULT.exec(line);
    if (!result) continue;
    const key = `${binary} ${result[1]}`;
    if (result[2] === 'ok') cases.push({key, status: 'passed'});
    else if (result[2] === 'FAILED') cases.push({key, status: 'failed'});
    else if (result[2] === 'bench') cases.push({key, status: 'bench'});
    else {
      cases.push({key, status: result[2]});
      ignored.push(key);
    }
  }
  if (binaries === 0) throw new InputError('Rust output: no `Running <target> (<binary>)` lines; capture stdout and stderr together');
  return {cases, problems: [], ignored};
}

function cargoMetadata(path) {
  const text = path
    ? readFileSync(path, 'utf8')
    : (() => {
        const result = spawnSync('cargo', ['metadata', '--no-deps', '--format-version', '1', '--locked', '--manifest-path', join(ROOT, 'rust/Cargo.toml')], {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024});
        if (result.error || result.status !== 0) throw new InputError(`cargo metadata failed: ${result.error ? result.error.message : result.stderr.trim()}`);
        return result.stdout;
      })();
  return JSON.parse(text);
}

function readPythonResults(path) {
  const report = JSON.parse(readFileSync(path, 'utf8'));
  if (!report || !Array.isArray(report.tests)) throw new InputError(`${path}: not tools/governance/unittest_results.py output`);
  const problems = [];
  if (report.discovered === 0) problems.push('Python run discovered no tests');
  for (const duplicate of report.duplicates || []) problems.push(`Python duplicate definition: ${duplicate}`);
  const cases = report.tests.map(test => ({key: test.id, status: test.outcome === 'passed' ? 'passed' : test.outcome}));
  return {cases, problems};
}

// ---------------------------------------------------------------------------
// Verification

/** Kotlin manual witnesses resolve against sources: a class file with `fun <method>`. */
function resolveKotlinSource(entry, root) {
  const lastDot = entry.class.lastIndexOf('.');
  const packagePath = entry.class.slice(0, lastDot).split('.').join('/');
  const simple = entry.class.slice(lastDot + 1);
  const bases = [];
  for (const top of ['apps', 'packages']) {
    const walk = (directory, depth) => {
      if (depth > 6 || !existsSync(directory)) return;
      for (const item of readdirSync(directory, {withFileTypes: true})) {
        if (!item.isDirectory() || item.name === 'node_modules' || item.name === 'build') continue;
        const child = join(directory, item.name);
        if (item.name === 'src') {
          for (const sourceSet of ['androidTest', 'test']) bases.push(join(child, sourceSet));
        } else walk(child, depth + 1);
      }
    };
    walk(join(root, top), 0);
  }
  const method = entry.method.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declares = new RegExp(`fun\\s+(${method}|\`${method}\`)\\s*\\(`);
  for (const base of bases) {
    for (const language of ['java', 'kotlin']) {
      const file = join(base, language, packagePath, `${simple}.kt`);
      if (existsSync(file) && new RegExp(`class\\s+${simple}\\b`).test(readFileSync(file, 'utf8')) && declares.test(readFileSync(file, 'utf8'))) return true;
    }
  }
  return false;
}

function groupByKey(cases) {
  const groups = new Map();
  for (const item of cases) {
    if (!groups.has(item.key)) groups.set(item.key, []);
    groups.get(item.key).push(item);
  }
  return groups;
}

/**
 * Check the witnesses against parsed results. `results` maps kind ->
 * {cases, problems}; `rustList` is parsed `--list` output or null.
 * Returns {failures, verified, notVerified, manual}.
 */
function verify(witnesses, results, {rustList = null, root = ROOT} = {}) {
  const failures = [];
  const verified = {};
  const notVerified = {};
  const manual = [];
  for (const [kind, result] of Object.entries(results)) failures.push(...result.problems.map(problem => `[${kind}] ${problem}`));
  const groups = Object.fromEntries(Object.entries(results).map(([kind, result]) => [kind, groupByKey(result.cases)]));
  const listed = rustList ? groupByKey(rustList.cases) : null;
  for (const witness of witnesses) {
    if (witness.manual) {
      let resolved = null;
      if (witness.kind === 'rust' && listed) resolved = listed.has(witness.key);
      if (witness.kind === 'kotlin') resolved = resolveKotlinSource(witness, root);
      if (resolved === false) failures.push(`[${witness.kind}] manual witness does not resolve to a test: ${witness.key} (${witness.stage}.json)`);
      manual.push({witness, resolved});
      continue;
    }
    const group = groups[witness.kind];
    if (!group) {
      notVerified[witness.kind] = (notVerified[witness.kind] || 0) + 1;
      continue;
    }
    const expected = witness.count || 1;
    const matches = group.get(witness.key) || [];
    const where = `${witness.key} (${witness.stage}.json)`;
    if (matches.length === 0) {
      const exists = witness.kind === 'rust' && listed && listed.has(witness.key);
      failures.push(`[${witness.kind}] missing witness: ${where}${exists ? ' - it exists but did not run' : ''}`);
      continue;
    }
    if (matches.length !== expected) {
      failures.push(`[${witness.kind}] witness ran ${matches.length} times, inventory expects ${expected}: ${where}`);
      continue;
    }
    const unpassed = matches.filter(match => match.status !== 'passed');
    if (unpassed.length > 0) {
      failures.push(`[${witness.kind}] witness did not pass (${[...new Set(unpassed.map(match => match.status))].join(', ')}): ${where}`);
      continue;
    }
    verified[witness.kind] = (verified[witness.kind] || 0) + 1;
  }
  return {failures, verified, notVerified, manual};
}

// ---------------------------------------------------------------------------
// CLI

function parseOptions(argv, spec) {
  const options = {rest: []};
  for (const [name, {multiple}] of Object.entries(spec)) options[name] = multiple ? [] : undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--') {
      options.rest = argv.slice(index + 1);
      break;
    }
    const name = argument.startsWith('--') ? argument.slice(2) : null;
    if (!name || !(name in spec)) throw new UsageError(`unknown argument \`${argument}\``);
    if (spec[name].flag) {
      options[name] = true;
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new UsageError(`${argument} needs a value`);
    index += 1;
    if (spec[name].multiple) options[name].push(value);
    else if (options[name] !== undefined) throw new UsageError(`${argument} may be given once`);
    else options[name] = value;
  }
  return options;
}

function runVerify(argv, {root = ROOT, inventoryDir = INVENTORY_DIR, log, error}) {
  const options = parseOptions(argv, {
    stage: {},
    jest: {},
    'rust-libtest': {},
    'rust-junit': {},
    'rust-list': {},
    'cargo-metadata': {},
    'kotlin-junit': {multiple: true},
    python: {},
  });
  if (options.rest.length > 0) throw new UsageError('verify takes no command');
  if (!options.stage) throw new UsageError('verify needs --stage');
  if (options['rust-libtest'] && options['rust-junit']) throw new UsageError('use either --rust-libtest or --rust-junit');
  const witnesses = loadInventories(options.stage, inventoryDir);
  const at = path => resolve(root, path);
  const results = {};
  let metadata = null;
  const needMetadata = () => (metadata ||= cargoMetadata(options['cargo-metadata'] && at(options['cargo-metadata'])));
  if (options.jest) results.jest = parseJestJson(JSON.parse(readFileSync(at(options.jest), 'utf8')), root);
  if (options['rust-libtest']) results.rust = parseLibtest(readFileSync(at(options['rust-libtest']), 'utf8'), needMetadata());
  if (options['rust-junit']) results.rust = readNextestJunit(at(options['rust-junit']));
  if (options['kotlin-junit'].length > 0) results.kotlin = readKotlinJunit(options['kotlin-junit'].map(at));
  if (options.python) results.python = readPythonResults(at(options.python));
  const rustList = options['rust-list'] ? parseLibtest(readFileSync(at(options['rust-list']), 'utf8'), needMetadata(), {listing: true}) : null;
  if (Object.keys(results).length === 0 && !rustList && !witnesses.some(witness => witness.manual && witness.kind === 'kotlin')) {
    throw new UsageError('no results supplied; pass --jest, --rust-libtest, --rust-junit, --kotlin-junit, --python or --rust-list');
  }
  const outcome = verify(witnesses, results, {rustList, root});
  const total = witnesses.length;
  log(`Witness inventory, stage ${options.stage} (cumulative): ${total} witnesses.`);
  for (const [kind, count] of Object.entries(outcome.verified)) log(`  ${kind}: ${count} verified passed`);
  for (const [kind, count] of Object.entries(outcome.notVerified)) log(`  ${kind}: ${count} not verified by this run (no ${kind} results supplied)`);
  if (results.rust && results.rust.ignored) log(`  rust: ${results.rust.ignored.length} #[ignore]d tests in the run (allowed only for tests that are not automated witnesses)`);
  for (const {witness, resolved} of outcome.manual) {
    const state = resolved === true ? 'resolves' : resolved === false ? 'DOES NOT RESOLVE' : 'not resolved by this run';
    log(`  manual (${state}): ${witness.key} - ${witness.reason}`);
  }
  if (outcome.failures.length > 0) {
    for (const failure of outcome.failures) error(`FAIL ${failure}`);
    error(`${outcome.failures.length} witness inventory failure(s).`);
    return 1;
  }
  log('Witness inventory check passed.');
  return 0;
}

function runCapture(argv, {root = ROOT, log}) {
  const options = parseOptions(argv, {output: {}});
  if (!options.output) throw new UsageError('capture needs --output');
  if (options.rest.length === 0) throw new UsageError('capture needs `-- <command...>`');
  const output = resolve(root, options.output);
  mkdirSync(dirname(output), {recursive: true});
  const fd = openSync(output, 'w');
  let result;
  try {
    result = spawnSync(options.rest[0], options.rest.slice(1), {cwd: root, stdio: ['ignore', fd, fd]});
  } finally {
    closeSync(fd);
  }
  process.stdout.write(readFileSync(output));
  if (result.error) throw new InputError(`${options.rest[0]}: ${result.error.message}`);
  log(`(output captured in ${relative(root, output)})`);
  return result.status ?? 1;
}

function runClean(argv, {root = ROOT, log}) {
  if (argv.length === 0) throw new UsageError('clean needs at least one directory');
  for (const path of argv) {
    if (isAbsolute(path) || path.split('/').includes('..') || !path.split('/').includes('build')) {
      throw new UsageError(`clean only removes repository-relative paths inside a build/ directory, not \`${path}\``);
    }
    rmSync(resolve(root, path), {recursive: true, force: true});
    log(`removed ${path}`);
  }
  return 0;
}

function runJest(argv, {root = ROOT, inventoryDir = INVENTORY_DIR, log}) {
  const options = parseOptions(argv, {stage: {}, all: {flag: true}, output: {}});
  if (!options.output) throw new UsageError('run-jest needs --output');
  if (Boolean(options.stage) === Boolean(options.all)) throw new UsageError('run-jest needs exactly one of --stage or --all');
  const output = resolve(root, options.output);
  mkdirSync(dirname(output), {recursive: true});
  // Never leave an earlier run's results for `verify` to read.
  rmSync(output, {force: true});
  let missing = 0;
  const args = [join(root, 'node_modules/jest/bin/jest.js'), '--config', join(root, JEST_CONFIG), '--ci', '--json', `--outputFile=${output}`, ...options.rest];
  if (options.stage) {
    const inventoried = [...new Set(loadInventories(options.stage, inventoryDir).filter(witness => witness.kind === 'jest' && !witness.manual).map(witness => witness.file))].sort();
    const files = inventoried.filter(file => existsSync(join(root, file)));
    // A deleted witness file is reported here and again, per witness, by `verify`.
    for (const file of inventoried.filter(path => !files.includes(path))) log(`Jest witness file ${file} does not exist.`);
    missing = inventoried.length - files.length;
    if (files.length === 0) throw new InputError(`no Jest witness files exist up to stage ${options.stage}`);
    log(`Running ${files.length} Jest witness files for stage ${options.stage}.`);
    args.push('--runTestsByPath', ...files.map(file => join(root, file)));
  }
  const result = spawnSync(process.execPath, args, {cwd: root, stdio: 'inherit'});
  if (result.error) throw new InputError(`jest: ${result.error.message}`);
  return missing > 0 ? 1 : (result.status ?? 1);
}

const USAGE = `Usage: node tools/governance/check-witness-inventory.cjs verify --stage <stage> [results...]
         results: --jest <jest.json> --rust-libtest <cargo-test.txt> | --rust-junit <nextest.xml>
                  --rust-list <cargo-test-list.txt> --cargo-metadata <metadata.json>
                  --kotlin-junit <dir> (repeatable) --python <python.json>
       node tools/governance/check-witness-inventory.cjs capture --output <file> -- <command...>
       node tools/governance/check-witness-inventory.cjs clean <build-dir...>
       node tools/governance/check-witness-inventory.cjs run-jest (--stage <stage> | --all) --output <file> [-- <jest args>]`;

function main(argv, {root = ROOT, inventoryDir = INVENTORY_DIR, log = line => process.stdout.write(`${line}\n`), error = line => process.stderr.write(`${line}\n`)} = {}) {
  const [command, ...rest] = argv;
  try {
    if (command === 'verify') return runVerify(rest, {root, inventoryDir, log, error});
    if (command === 'capture') return runCapture(rest, {root, log});
    if (command === 'run-jest') return runJest(rest, {root, inventoryDir, log});
    if (command === 'clean') return runClean(rest, {root, log});
    if (command === '--help' || command === '-h') {
      log(USAGE);
      return 0;
    }
    throw new UsageError(command ? `unknown command \`${command}\`` : 'missing command');
  } catch (caught) {
    if (caught instanceof UsageError) error(`check-witness-inventory: ${caught.message}\n\n${USAGE}`);
    else if (caught instanceof InputError || caught instanceof SyntaxError || caught.code === 'ENOENT') error(`check-witness-inventory: ${caught.message}`);
    else throw caught;
    return 2;
  }
}

module.exports = {
  INVENTORY_DIR,
  loadInventories,
  main,
  parseJestJson,
  parseJunitXml,
  parseLibtest,
  readKotlinJunit,
  readPythonResults,
  resolveBinary,
  validateInventory,
  verify,
  witnessKey,
};

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
