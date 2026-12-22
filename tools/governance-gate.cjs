#!/usr/bin/env node
// Saddle governance gate: one executable catalog of checks, run by stage or ID.
// The catalog lives in tools/governance/catalog.json; see GOVERNANCE.md
// ("Proposed Gate Catalog") for the stage model. Zero dependencies.
'use strict';

const {spawnSync} = require('node:child_process');
const {accessSync, constants, existsSync, readFileSync, statSync} = require('node:fs');
const {delimiter, isAbsolute, join, resolve} = require('node:path');

const ROOT = resolve(__dirname, '..');
const CATALOG_PATH = join(__dirname, 'governance', 'catalog.json');
const CHECK_FIELDS = new Set(['id', 'stage', 'summary', 'risk', 'tools', 'steps']);
const STEP_FIELDS = new Set(['argv', 'cwd', 'env']);

/** Find an executable on PATH (or check an explicit path). */
function findExecutable(name, env) {
  const isFile = candidate => {
    try {
      accessSync(candidate, constants.X_OK);
      return statSync(candidate).isFile();
    } catch {
      return false;
    }
  };
  if (name.includes('/')) return isFile(name) ? name : null;
  for (const directory of (env.PATH || '').split(delimiter)) {
    if (directory && isFile(join(directory, name))) return join(directory, name);
  }
  return null;
}

/**
 * Tools that are not a plain executable on PATH. Each probe returns null when
 * the tool is available, or a message telling the developer how to provide it.
 */
const PROBES = {
  node_modules: (root) =>
    existsSync(join(root, 'node_modules', '.package-lock.json')) ? null : 'node_modules is not installed; run `npm ci`',
  'android-sdk': (root, env) => {
    for (const variable of ['ANDROID_HOME', 'ANDROID_SDK_ROOT']) {
      if (env[variable] && existsSync(env[variable])) return null;
    }
    const properties = join(root, 'apps/saddle/android/local.properties');
    if (existsSync(properties) && /^\s*sdk\.dir\s*=/m.test(readFileSync(properties, 'utf8'))) return null;
    return 'no Android SDK found; set ANDROID_HOME or sdk.dir in apps/saddle/android/local.properties';
  },
  'c++': (root, env) => {
    const compiler = env.CXX || 'c++';
    return findExecutable(compiler, env) ? null : `C++20 compiler \`${compiler}\` not found on PATH (set CXX to override)`;
  },
};

function checkTool(tool, root, env) {
  if (PROBES[tool]) return PROBES[tool](root, env);
  return findExecutable(tool, env) ? null : `\`${tool}\` not found on PATH`;
}

/** Parse and strictly validate a catalog so malformed entries fail closed. */
function validateCatalog(catalog) {
  const fail = message => {
    throw new Error(`Invalid governance catalog: ${message}`);
  };
  if (!catalog || !Array.isArray(catalog.stages) || catalog.stages.length === 0) fail('`stages` must be a non-empty array');
  if (!Array.isArray(catalog.checks)) fail('`checks` must be an array');
  const ids = new Set();
  for (const check of catalog.checks) {
    const label = check && typeof check.id === 'string' ? check.id : JSON.stringify(check);
    for (const key of Object.keys(check || {})) if (!CHECK_FIELDS.has(key)) fail(`${label}: unknown field \`${key}\``);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(check.id || '')) fail(`${label}: id must be kebab-case`);
    if (ids.has(check.id)) fail(`${label}: duplicate id`);
    ids.add(check.id);
    if (!catalog.stages.includes(check.stage)) fail(`${label}: unknown stage \`${check.stage}\``);
    for (const key of ['summary', 'risk']) if (typeof check[key] !== 'string' || !check[key].trim()) fail(`${label}: missing ${key}`);
    if (!Array.isArray(check.tools) || check.tools.some(tool => typeof tool !== 'string' || !tool)) fail(`${label}: tools must be an array of names`);
    if (!Array.isArray(check.steps) || check.steps.length === 0) fail(`${label}: steps must be a non-empty array`);
    for (const step of check.steps) {
      for (const key of Object.keys(step || {})) if (!STEP_FIELDS.has(key)) fail(`${label}: unknown step field \`${key}\``);
      if (!Array.isArray(step.argv) || step.argv.length === 0 || step.argv.some(arg => typeof arg !== 'string')) fail(`${label}: step argv must be a non-empty string array`);
      if (step.cwd !== undefined && (typeof step.cwd !== 'string' || isAbsolute(step.cwd))) fail(`${label}: step cwd must be repository-relative`);
      if (step.env !== undefined && (typeof step.env !== 'object' || Object.values(step.env).some(value => typeof value !== 'string'))) fail(`${label}: step env must map names to strings`);
    }
  }
  return catalog;
}

function loadCatalog(path = CATALOG_PATH) {
  return validateCatalog(JSON.parse(readFileSync(path, 'utf8')));
}

/** Select checks by cumulative stage or by explicit IDs, rejecting unknown values. */
function selectChecks(catalog, {stage, ids}) {
  if (stage !== undefined && ids.length > 0) throw new UsageError('use either --stage or --check, not both');
  if (stage !== undefined) {
    const limit = catalog.stages.indexOf(stage);
    if (limit < 0) throw new UsageError(`unknown stage \`${stage}\` (expected one of: ${catalog.stages.join(', ')})`);
    return catalog.checks.filter(check => catalog.stages.indexOf(check.stage) <= limit);
  }
  if (ids.length === 0) throw new UsageError('nothing selected; pass --stage <stage>, --check <id>, or --list');
  const unknown = ids.filter(id => !catalog.checks.some(check => check.id === id));
  if (unknown.length > 0) {
    throw new UsageError(`unknown check id: ${unknown.join(', ')} (known: ${catalog.checks.map(check => check.id).join(', ')})`);
  }
  return catalog.checks.filter(check => ids.includes(check.id));
}

class UsageError extends Error {}

function formatSeconds(milliseconds) {
  return `${(milliseconds / 1000).toFixed(1)}s`;
}

/**
 * Run every selected check, continuing after failures. A missing required tool
 * fails the check without running it. Returns per-check results.
 */
function runChecks(checks, {root = ROOT, env = process.env, log = line => process.stdout.write(`${line}\n`), stdio = 'inherit'} = {}) {
  const results = [];
  for (const check of checks) {
    const started = Date.now();
    log(`\n==> ${check.id} (${check.stage}): ${check.summary}`);
    const missing = check.tools.map(tool => checkTool(tool, root, env)).filter(Boolean);
    let status = 'PASS';
    let detail = '';
    if (missing.length > 0) {
      status = 'MISSING-TOOL';
      detail = missing.join('; ');
      log(`    missing required tool: ${detail}`);
    } else {
      const failures = [];
      for (const step of check.steps) {
        const cwd = resolve(root, step.cwd || '.');
        log(`--> ${step.cwd ? `(cd ${step.cwd}) ` : ''}${step.argv.join(' ')}`);
        const command = step.argv[0].includes('/') ? resolve(cwd, step.argv[0]) : step.argv[0];
        const result = spawnSync(command, step.argv.slice(1), {cwd, env: {...env, ...step.env}, stdio});
        if (result.error) failures.push(`${step.argv[0]}: ${result.error.message}`);
        else if (result.status !== 0) failures.push(`${step.argv.join(' ')} exited ${result.status ?? result.signal}`);
      }
      if (failures.length > 0) {
        status = 'FAIL';
        detail = failures.join('; ');
      }
    }
    const duration = Date.now() - started;
    results.push({id: check.id, stage: check.stage, status, duration, detail});
    log(`${status.padEnd(12)} ${check.id} ${formatSeconds(duration)}${detail ? ` - ${detail}` : ''}`);
  }
  return results;
}

function listChecks(checks, json, log) {
  if (json) {
    log(JSON.stringify(checks, null, 2));
    return;
  }
  const width = Math.max(...checks.map(check => check.id.length), 2);
  log(`${'ID'.padEnd(width)}  ${'STAGE'.padEnd(7)}  TOOLS / RISK`);
  for (const check of checks) {
    log(`${check.id.padEnd(width)}  ${check.stage.padEnd(7)}  [${check.tools.join(', ')}] ${check.risk}`);
  }
}

function parseArguments(argv) {
  const options = {ids: [], list: false, json: false, stage: undefined};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) throw new UsageError(`${argument} needs a value`);
      index += 1;
      return next;
    };
    if (argument === '--list') options.list = true;
    else if (argument === '--json') options.json = true;
    else if (argument === '--stage') {
      if (options.stage !== undefined) throw new UsageError('--stage may be given once');
      options.stage = value();
    } else if (argument === '--check') options.ids.push(value());
    else if (argument === '--help' || argument === '-h') options.help = true;
    else throw new UsageError(`unknown argument \`${argument}\``);
  }
  return options;
}

const USAGE = `Usage: node tools/governance-gate.cjs --list [--json] [--stage <stage>]
       node tools/governance-gate.cjs --stage <commit|push|ci|release>
       node tools/governance-gate.cjs --check <id> [--check <id> ...]

--stage runs every check whose earliest stage is at or before <stage>.
--check runs single checks for diagnosis; it never substitutes for a stage.`;

/** CLI entry point; returns the process exit code. */
function main(argv, {catalog, root = ROOT, env = process.env, log = line => process.stdout.write(`${line}\n`), error = line => process.stderr.write(`${line}\n`), stdio = 'inherit'} = {}) {
  let options;
  try {
    options = parseArguments(argv);
    if (options.help) {
      log(USAGE);
      return 0;
    }
    const resolved = validateCatalog(catalog || loadCatalog());
    if (options.list) {
      const checks = options.stage === undefined && options.ids.length === 0 ? resolved.checks : selectChecks(resolved, options);
      listChecks(checks, options.json, log);
      return 0;
    }
    if (options.json) throw new UsageError('--json only applies to --list');
    const results = runChecks(selectChecks(resolved, options), {root, env, log, stdio});
    const total = results.reduce((sum, result) => sum + result.duration, 0);
    log('\nSummary:');
    for (const result of results) log(`  ${result.status.padEnd(12)} ${result.id.padEnd(24)} ${formatSeconds(result.duration)}`);
    const failed = results.filter(result => result.status !== 'PASS');
    log(`${results.length - failed.length}/${results.length} passed in ${formatSeconds(total)}`);
    return failed.length === 0 ? 0 : 1;
  } catch (caught) {
    if (caught instanceof UsageError) {
      error(`governance-gate: ${caught.message}\n\n${USAGE}`);
      return 2;
    }
    error(`governance-gate: ${caught.message}`);
    return 2;
  }
}

module.exports = {CATALOG_PATH, ROOT, loadCatalog, main, runChecks, selectChecks, validateCatalog};

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
