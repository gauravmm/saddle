#!/usr/bin/env node
// Advisory change-control classifier (GOVERNANCE.md section 3 item 5;
// .agents/skills/project-governance/references/review.md). Zero dependencies.
//
// Usage: node tools/governance/classify-change.cjs --base <rev> --head <rev>
//          [--rules <change-classes.json>] [--catalog <catalog.json>] [--enforce]
//
// Diffs the unique merge base of <base> and <head> against <head> with
// `git diff --raw -z --no-renames`, classifies every path as G-engine, G-deps,
// N or I (precedence in that order; unknown paths are G-engine), escalates
// manifests whose policy keys changed, scans added lines of I files for new
// suppressions, and prints a Markdown summary.
//
// Exit codes: 1 on any error (bad revision, ambiguous merge base, unparseable
// diff, rules or manifest). Otherwise, without --enforce, the classifier is
// advisory and exits 0. With --enforce it returns the decision-table code:
// 1 for a symlink touching a protected path, 3 for a possible G-engine
// weakening alongside I changes, 2 when review is required, 0 otherwise. Saddle has one maintainer, so CI runs it advisory only:
// this is reduced assurance (it catches drift and agent overreach, not a
// two-person rule).
'use strict';

const {spawnSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {join, posix} = require('node:path');

const CLASSES = ['G-engine', 'G-deps', 'N', 'I'];
const ZERO = /^0+$/;

class ClassifierError extends Error {}

function git(args, {cwd, encoding = 'utf8', allowFailure = false} = {}) {
  const result = spawnSync('git', args, {cwd, encoding, maxBuffer: 256 * 1024 * 1024});
  if (result.error) throw new ClassifierError(`git ${args[0]}: ${result.error.message}`);
  if (result.status !== 0 && !allowFailure) {
    const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString('utf8') : result.stderr;
    throw new ClassifierError(`git ${args.join(' ')} failed: ${String(stderr).trim()}`);
  }
  return result;
}

/** Translate a path glob into an anchored regular expression. */
function globToRegExp(glob) {
  let source = '';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index];
    if (char === '*' && glob[index + 1] === '*') {
      index += 1;
      if (glob[index + 1] === '/') {
        index += 1;
        source += '(?:.*/)?';
      } else source += '.*';
    } else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else if (char === '{') {
      const end = glob.indexOf('}', index);
      if (end < 0) throw new ClassifierError(`unbalanced brace in glob \`${glob}\``);
      source += `(?:${glob.slice(index + 1, end).split(',').map(part => part.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('|')})`;
      index = end;
    } else source += char.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${source}$`, 's');
}

/** Load and validate the rules file; malformed rules are infrastructure errors. */
function loadRules(rulesPath, catalogPath) {
  let rules;
  try {
    rules = JSON.parse(readFileSync(rulesPath, 'utf8'));
  } catch (caught) {
    throw new ClassifierError(`cannot read rules ${rulesPath}: ${caught.message}`);
  }
  for (const key of ['gEngine', 'gDeps', 'neutral', 'implementation', 'suppressions']) {
    if (!Array.isArray(rules[key])) throw new ClassifierError(`rules: \`${key}\` must be an array`);
  }
  const extra = [];
  if (catalogPath) {
    let catalog;
    try {
      catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
    } catch (caught) {
      throw new ClassifierError(`cannot read catalog ${catalogPath}: ${caught.message}`);
    }
    if (!Array.isArray(catalog.checks)) throw new ClassifierError('catalog: `checks` must be an array');
    // Repository paths the gate runs are protected runner entrypoints.
    for (const check of catalog.checks) {
      for (const step of check.steps || []) {
        for (const argument of step.argv || []) {
          const path = posix.normalize(posix.join(step.cwd || '.', argument));
          if (/^[\w.@+-]+(\/[\w.@+-]+)+$/.test(path) && !path.startsWith('../')) extra.push(path.replace(/^\.\//, ''));
        }
      }
    }
  }
  const compile = list => list.map(globToRegExp);
  return {
    gEngine: compile([...rules.gEngine, ...extra]),
    gDeps: compile(rules.gDeps),
    neutral: compile(rules.neutral),
    implementation: compile(rules.implementation),
    policyKeys: rules.policyKeys || {packageJson: [], cargoTables: [], cargoPackageKeys: []},
    suppressions: rules.suppressions.map(entry => ({family: entry.family, pattern: new RegExp(entry.pattern)})),
  };
}

function classifyPath(path, rules) {
  const matches = list => list.some(pattern => pattern.test(path));
  if (matches(rules.gEngine)) return 'G-engine';
  if (matches(rules.gDeps)) return 'G-deps';
  if (matches(rules.neutral)) return 'N';
  if (matches(rules.implementation)) return 'I';
  return 'G-engine';
}

/** Parse `git diff --raw -z` output; any unexpected record is an error. */
function parseRaw(buffer) {
  const tokens = buffer.toString('utf8').split('\0');
  if (tokens[tokens.length - 1] === '') tokens.pop();
  const entries = [];
  for (let index = 0; index < tokens.length; ) {
    const match = /^:(\d{6}) (\d{6}) ([0-9a-f]{4,64}) ([0-9a-f]{4,64}) ([ACDMRTUX])(\d{0,3})$/.exec(tokens[index]);
    if (!match) throw new ClassifierError(`cannot parse raw diff record ${JSON.stringify(tokens[index])}`);
    const [, srcMode, dstMode, srcSha, dstSha, status] = match;
    const pathCount = status === 'R' || status === 'C' ? 2 : 1;
    const paths = tokens.slice(index + 1, index + 1 + pathCount);
    if (paths.length !== pathCount || paths.some(path => path === '' || path.startsWith(':'))) {
      throw new ClassifierError(`raw diff record ${JSON.stringify(tokens[index])} is missing its path`);
    }
    entries.push({srcMode, dstMode, srcSha, dstSha, status, paths});
    index += 1 + pathCount;
  }
  return entries;
}

function showFile(cwd, revision, path) {
  const result = git(['cat-file', 'blob', `${revision}:${path}`], {cwd, allowFailure: true});
  return result.status === 0 ? result.stdout : null;
}

function packagePolicy(text, keys, label) {
  if (text === null) return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (caught) {
    throw new ClassifierError(`cannot parse ${label}: ${caught.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ClassifierError(`${label} is not a JSON object`);
  return Object.fromEntries(keys.map(key => [key, JSON.stringify(parsed[key] ?? null)]));
}

/** Extract policy tables and [package] policy keys from Cargo.toml text. */
function cargoPolicy(text, tables, packageKeys, label) {
  if (text === null) return {};
  const policy = {};
  const tableMatches = name => tables.some(entry => (entry.endsWith('.*') ? name.startsWith(entry.slice(0, -1)) : name === entry));
  let table = '';
  let depth = 0;
  let multiline = false;
  let pendingKey = null;
  const lines = text.split(/\r?\n/);
  for (let number = 0; number < lines.length; number += 1) {
    const raw = lines[number];
    const triples = (raw.match(/"""|'''/g) || []).length;
    const line = multiline ? raw.trim() : raw.replace(/\s+#.*$|^\s*#.*$/, '').trim();
    if (triples % 2 === 1) multiline = !multiline;
    if (line === '') continue;
    if (depth === 0 && !multiline && line.startsWith('[')) {
      const header = /^\[\[?\s*([^\][]+?)\s*\]\]?$/.exec(line);
      if (!header) throw new ClassifierError(`cannot parse ${label} line ${number + 1}: bad table header`);
      table = header[1].replace(/\s*\.\s*/g, '.');
      if (tableMatches(table)) policy[`[${table}]`] = `${policy[`[${table}]`] || ''}\n`;
      continue;
    }
    depth += (line.match(/\[/g) || []).length - (line.match(/\]/g) || []).length;
    if (depth < 0) throw new ClassifierError(`cannot parse ${label} line ${number + 1}: unbalanced brackets`);
    const keyMatch = /^([\w.-]+|"[^"]*")\s*=/.exec(line);
    const key = keyMatch && pendingKey === null ? keyMatch[1] : pendingKey;
    if (tableMatches(table)) policy[`[${table}]`] += `${line}\n`;
    else if (table === 'package' && key && packageKeys.includes(key)) policy[`package.${key}`] = `${policy[`package.${key}`] || ''}${line}\n`;
    pendingKey = depth > 0 ? key : null;
  }
  if (depth !== 0 || multiline) throw new ClassifierError(`cannot parse ${label}: unterminated array or string`);
  return policy;
}

const sameKeys = (left, right) => {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].filter(key => left[key] !== right[key]);
};

/** Return policy keys that changed between base and head for a manifest. */
function policyChanges(cwd, base, head, path, rules) {
  const name = posix.basename(path);
  const before = showFile(cwd, base, path);
  const after = showFile(cwd, head, path);
  if (name === 'package.json') {
    const keys = rules.policyKeys.packageJson || [];
    return sameKeys(packagePolicy(before, keys, `${path} at base`), packagePolicy(after, keys, `${path} at head`));
  }
  if (name === 'Cargo.toml') {
    const {cargoTables = [], cargoPackageKeys = []} = rules.policyKeys;
    return sameKeys(cargoPolicy(before, cargoTables, cargoPackageKeys, `${path} at base`), cargoPolicy(after, cargoTables, cargoPackageKeys, `${path} at head`));
  }
  return [];
}

/** Added lines (with head line numbers) of one path between two commits. */
function addedLines(cwd, base, head, path) {
  const result = git(['diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', base, head, '--', `:(literal)${path}`], {cwd, encoding: 'buffer'});
  const added = [];
  let line = 0;
  let inHunk = false;
  for (const text of result.stdout.toString('utf8').split('\n')) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
    if (hunk) {
      inHunk = true;
      line = Number(hunk[1]);
    } else if (inHunk && text.startsWith('+')) {
      added.push({line, text: text.slice(1)});
      line += 1;
    } else if (inHunk && text.startsWith(' ')) line += 1;
  }
  return added;
}

function findSuppressions(lines, rules) {
  const found = [];
  for (const {line, text} of lines) {
    for (const {family, pattern} of rules.suppressions) {
      if (pattern.test(text)) found.push({line, family, text: text.trim().slice(0, 160)});
    }
  }
  return found;
}

function resolveCommit(cwd, revision, label) {
  if (typeof revision !== 'string' || !revision || revision.startsWith('-') || ZERO.test(revision)) {
    throw new ClassifierError(`${label} revision is missing or invalid`);
  }
  const result = git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${revision}^{commit}`], {cwd, allowFailure: true});
  if (result.status !== 0) throw new ClassifierError(`${label} revision \`${revision}\` is not a commit in this repository`);
  return result.stdout.trim();
}

/** Classify the change from base to head. Throws ClassifierError on any failure. */
function classify({cwd, base, head, rules}) {
  const baseSha = resolveCommit(cwd, base, 'base');
  const headSha = resolveCommit(cwd, head, 'head');
  const bases = git(['merge-base', '--all', baseSha, headSha], {cwd, allowFailure: true}).stdout.trim().split('\n').filter(Boolean);
  if (bases.length !== 1) throw new ClassifierError(`expected one merge base of ${baseSha} and ${headSha}, found ${bases.length}`);
  const diffBase = bases[0];
  const raw = git(['diff', '--raw', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--ignore-submodules=none', '--abbrev=40', diffBase, headSha, '--'], {cwd, encoding: 'buffer'});
  const entries = parseRaw(raw.stdout);
  const files = [];
  const infrastructure = [];
  const weakening = [];
  for (const entry of entries) {
    for (const path of entry.paths) {
      let klass = classifyPath(path, rules);
      const notes = [];
      const symlink = entry.srcMode === '120000' || entry.dstMode === '120000';
      if (entry.srcMode === '160000' || entry.dstMode === '160000') {
        klass = 'G-engine';
        notes.push('submodule');
      }
      if (symlink) {
        let target = null;
        if (entry.dstMode === '120000' && !ZERO.test(entry.dstSha)) {
          target = git(['cat-file', 'blob', entry.dstSha], {cwd}).stdout;
          target = posix.normalize(posix.join(posix.dirname(path), target));
        }
        notes.push(target ? `symlink to ${JSON.stringify(target)}` : 'symlink');
        if (klass === 'G-engine' || (target && classifyPath(target, rules) === 'G-engine') || (target && target.startsWith('../'))) {
          infrastructure.push(`symlink ${JSON.stringify(path)} touches a protected path`);
        }
      }
      if (klass === 'G-deps') {
        const changed = policyChanges(cwd, diffBase, headSha, path, rules);
        if (changed.length > 0) {
          klass = 'G-engine';
          notes.push(`policy keys changed: ${changed.join(', ')}`);
        }
      }
      let suppressions = [];
      if (klass === 'I' || klass === 'G-engine') {
        if (entry.status !== 'D') suppressions = findSuppressions(addedLines(cwd, diffBase, headSha, path), rules);
      }
      if (klass === 'G-engine') {
        if (entry.status === 'D') weakening.push(`${JSON.stringify(path)} deleted`);
        if (suppressions.length > 0) weakening.push(`${JSON.stringify(path)} gains ${suppressions.length} suppression(s)`);
      }
      files.push({path, status: entry.status, klass, notes, suppressions: klass === 'I' ? suppressions : []});
    }
  }
  const has = klass => files.some(file => file.klass === klass);
  const newSuppressions = files.some(file => file.suppressions.length > 0);
  let decision;
  if (infrastructure.length > 0) decision = {code: 1, reason: 'symlink redirect of a protected path'};
  else if (weakening.length > 0 && has('I')) decision = {code: 3, reason: 'possible G-engine weakening mixed with implementation changes'};
  else if (has('G-engine')) decision = {code: 2, reason: 'policy-owner review (G-engine change)'};
  else if (has('G-deps') || newSuppressions) decision = {code: 2, reason: has('G-deps') ? 'maintainer review (dependency change)' : 'maintainer review (new suppression in I)'};
  else decision = {code: 0, reason: 'ordinary change'};
  return {baseSha, headSha, diffBase, files, infrastructure, weakening, decision};
}

// eslint-disable-next-line no-control-regex -- paths with control characters must be detected so they are quoted, not rendered.
const showPath = path => (/[\u0000-\u001f`|\u007f]/.test(path) ? JSON.stringify(path) : `\`${path}\``);

function summarize(result, enforce) {
  const lines = ['## Change-control classification', ''];
  lines.push(enforce ? 'Mode: enforce.' : 'Mode: advisory, reduced assurance (solo maintainer; nothing is blocked).');
  lines.push('', `Diff: \`${result.diffBase.slice(0, 12)}..${result.headSha.slice(0, 12)}\` (${result.files.length} path${result.files.length === 1 ? '' : 's'})`);
  lines.push(`Decision: exit ${result.decision.code}, ${result.decision.reason}.`, '');
  for (const klass of CLASSES) {
    const files = result.files.filter(file => file.klass === klass);
    lines.push(`### ${klass} (${files.length})`);
    for (const file of files) lines.push(`- ${file.status} ${showPath(file.path)}${file.notes.length ? ` (${file.notes.join('; ')})` : ''}`);
    lines.push('');
  }
  const suppressions = result.files.flatMap(file => file.suppressions.map(item => ({...item, path: file.path})));
  lines.push(`### New suppressions in I files (${suppressions.length})`);
  for (const item of suppressions) lines.push(`- ${showPath(item.path)}:${item.line} [${item.family}] ${JSON.stringify(item.text)}`);
  if (result.weakening.length > 0) lines.push('', '### Possible G-engine weakening (heuristic)', ...result.weakening.map(item => `- ${item}`));
  if (result.infrastructure.length > 0) lines.push('', '### Infrastructure failures', ...result.infrastructure.map(item => `- ${item}`));
  return `${lines.join('\n')}\n`;
}

function parseArguments(argv) {
  const options = {enforce: false, rules: join(__dirname, 'change-classes.json'), catalog: join(__dirname, 'catalog.json')};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined) throw new ClassifierError(`${argument} needs a value`);
      index += 1;
      return next;
    };
    if (argument === '--base') options.base = value();
    else if (argument === '--head') options.head = value();
    else if (argument === '--rules') options.rules = value();
    else if (argument === '--catalog') options.catalog = value();
    else if (argument === '--no-catalog') options.catalog = null;
    else if (argument === '--enforce') options.enforce = true;
    else throw new ClassifierError(`unknown argument \`${argument}\``);
  }
  if (!options.base || !options.head) throw new ClassifierError('--base and --head are required');
  return options;
}

/** CLI entry point; returns the exit code. */
function main(argv, {cwd = process.cwd(), log = text => process.stdout.write(text), error = text => process.stderr.write(text)} = {}) {
  try {
    const options = parseArguments(argv);
    const rules = loadRules(options.rules, options.catalog);
    const result = classify({cwd, base: options.base, head: options.head, rules});
    log(summarize(result, options.enforce));
    return options.enforce ? result.decision.code : 0;
  } catch (caught) {
    error(`classify-change: ${caught.message}\n`);
    return 1;
  }
}

module.exports = {classify, classifyPath, cargoPolicy, globToRegExp, loadRules, main, parseRaw, ClassifierError};

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
