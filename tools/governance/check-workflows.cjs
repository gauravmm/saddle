#!/usr/bin/env node
// Workflow and Gradle wrapper policy check for the `workflows-and-wrapper`
// gate (GOVERNANCE.md, A10). Zero dependencies. Fails when:
//   - a workflow or local composite action `uses:` something other than a
//     40-hex commit SHA (local `./` actions excepted; `docker://` needs a
//     sha256 digest);
//   - a workflow has no top-level `permissions:`, grants write at the top
//     level, or a job grants write without a reviewed allowlist entry in
//     workflow-policy.json (unused allowlist entries also fail);
//   - an `actions/checkout` step lacks `persist-credentials: false`;
//   - a workflow triggers on `pull_request_target`;
//   - gradle-wrapper.properties lacks `distributionSha256Sum`, or
//     gradle-wrapper.jar does not hash to the pinned value.
// The YAML reader below handles the block-style subset GitHub workflows use
// and throws on anything it does not understand, so the check fails closed.
'use strict';

const {createHash} = require('node:crypto');
const {existsSync, readdirSync, readFileSync, statSync} = require('node:fs');
const {join, relative, resolve} = require('node:path');

const ROOT = resolve(__dirname, '..', '..');
const POLICY_PATH = join(__dirname, 'workflow-policy.json');
const WRAPPER_DIR = 'apps/saddle/android/gradle/wrapper';

class YamlError extends Error {}

/** Remove a trailing comment that is outside quotes. */
function stripComment(text) {
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote) {
        if (quote === "'" && text[index + 1] === "'") index += 1;
        else quote = null;
      } else if (char === '\\' && quote === '"') index += 1;
    } else if (char === '"' || char === "'") {
      if (index === 0 || /[\s[{,:-]/.test(text[index - 1])) quote = char;
    } else if (char === '#' && (index === 0 || /\s/.test(text[index - 1]))) {
      return text.slice(0, index).trimEnd();
    }
  }
  return text.trimEnd();
}

const BLOCK_SCALAR = /^[|>][-+1-9]*$/;

/** Find the `key: value` split outside quotes, or -1 for a plain scalar. */
function findColon(text) {
  let quote = null;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = null;
    } else if ((char === '"' || char === "'") && index === 0) quote = char;
    else if (char === ':' && (index + 1 === text.length || text[index + 1] === ' ')) return index;
    else if (char === '{' || char === '[') return -1;
  }
  return -1;
}

/**
 * Split text into logical lines with the column at which their content starts,
 * dropping comments, blank lines, document markers, and block scalar bodies.
 */
function logicalLines(text) {
  const lines = [];
  const raw = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  let blockColumn = -1;
  for (let number = 0; number < raw.length; number += 1) {
    const line = raw[number];
    const indent = line.length - line.trimStart().length;
    if (blockColumn >= 0) {
      if (line.trim() === '' || indent > blockColumn) continue;
      blockColumn = -1;
    }
    if (/^\s*\t/.test(line)) throw new YamlError(`line ${number + 1}: tab indentation`);
    const content = stripComment(line.trim());
    if (content === '' || content === '---' || content === '...') continue;
    lines.push({indent, content, line: number + 1});
    // A block scalar's body is everything indented past its key's column.
    let cursor = content;
    let column = indent;
    while (cursor.startsWith('- ')) {
      const rest = cursor.slice(2).trimStart();
      column += cursor.length - rest.length;
      cursor = rest;
    }
    const colon = findColon(cursor);
    const value = colon >= 0 ? cursor.slice(colon + 1).trim() : cursor;
    if (BLOCK_SCALAR.test(value)) blockColumn = column;
  }
  return lines;
}

function unquote(text, line) {
  if (text.startsWith('"')) {
    if (!text.endsWith('"') || text.length < 2) throw new YamlError(`line ${line}: unterminated string`);
    return JSON.parse(text);
  }
  if (text.startsWith("'")) {
    if (!text.endsWith("'") || text.length < 2) throw new YamlError(`line ${line}: unterminated string`);
    return text.slice(1, -1).replace(/''/g, "'");
  }
  return text;
}

function splitFlow(body, line) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index];
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '[' || char === '{') depth += 1;
    else if (char === ']' || char === '}') depth -= 1;
    else if (char === ',' && depth === 0) {
      parts.push(body.slice(start, index).trim());
      start = index + 1;
    }
  }
  if (quote || depth !== 0) throw new YamlError(`line ${line}: unbalanced flow collection`);
  const last = body.slice(start).trim();
  if (last) parts.push(last);
  return parts;
}

function scalar(text, line) {
  if (BLOCK_SCALAR.test(text)) return '<block scalar>';
  if (text.startsWith('[')) {
    if (!text.endsWith(']')) throw new YamlError(`line ${line}: multi-line flow sequences are not supported`);
    return splitFlow(text.slice(1, -1), line).map(part => scalar(part, line));
  }
  if (text.startsWith('{')) {
    if (!text.endsWith('}')) throw new YamlError(`line ${line}: multi-line flow mappings are not supported`);
    const result = {};
    for (const part of splitFlow(text.slice(1, -1), line)) {
      const colon = findColon(part);
      if (colon < 0) throw new YamlError(`line ${line}: flow mapping entry without a key`);
      result[unquote(part.slice(0, colon).trim(), line)] = scalar(part.slice(colon + 1).trim(), line);
    }
    return result;
  }
  if (/^[&*!]/.test(text)) throw new YamlError(`line ${line}: anchors, aliases and tags are not supported`);
  const value = unquote(text, line);
  if (value === text && (text === 'true' || text === 'false')) return text === 'true';
  return value;
}

/** Parse the block-style YAML subset used by workflow files into plain JS. */
function parseYaml(text) {
  const lines = logicalLines(text);
  let position = 0;

  function parseNode(indent) {
    const first = lines[position];
    if (first.content === '-' || first.content.startsWith('- ')) return parseSequence(indent);
    if (findColon(first.content) < 0) {
      position += 1;
      return scalar(first.content, first.line);
    }
    return parseMapping(indent);
  }

  function parseChild(parentIndent, allowSameIndentSequence) {
    const next = lines[position];
    if (!next) return null;
    if (next.indent > parentIndent) return parseNode(next.indent);
    if (allowSameIndentSequence && next.indent === parentIndent && (next.content === '-' || next.content.startsWith('- '))) {
      return parseSequence(parentIndent);
    }
    return null;
  }

  function parseSequence(indent) {
    const result = [];
    while (position < lines.length && lines[position].indent === indent) {
      const current = lines[position];
      if (current.content !== '-' && !current.content.startsWith('- ')) break;
      if (current.content === '-') {
        position += 1;
        result.push(parseChild(indent, false));
        continue;
      }
      const rest = current.content.slice(2).trimStart();
      // Re-read the item body as a node starting at its own column.
      lines[position] = {indent: indent + (current.content.length - rest.length), content: rest, line: current.line};
      result.push(parseNode(lines[position].indent));
    }
    if (position < lines.length && lines[position].indent > indent) {
      throw new YamlError(`line ${lines[position].line}: unexpected indentation`);
    }
    return result;
  }

  function parseMapping(indent) {
    const result = {};
    while (position < lines.length && lines[position].indent === indent) {
      const current = lines[position];
      if (current.content === '-' || current.content.startsWith('- ')) {
        throw new YamlError(`line ${current.line}: sequence item where a mapping key was expected`);
      }
      const colon = findColon(current.content);
      if (colon < 0) throw new YamlError(`line ${current.line}: expected \`key: value\``);
      const key = unquote(current.content.slice(0, colon).trim(), current.line);
      if (Object.prototype.hasOwnProperty.call(result, key)) throw new YamlError(`line ${current.line}: duplicate key \`${key}\``);
      const value = current.content.slice(colon + 1).trim();
      position += 1;
      result[key] = value === '' ? parseChild(indent, true) : scalar(value, current.line);
    }
    if (position < lines.length && lines[position].indent > indent) {
      throw new YamlError(`line ${lines[position].line}: unexpected indentation`);
    }
    return result;
  }

  if (lines.length === 0) return null;
  const document = parseNode(lines[0].indent);
  if (position < lines.length) throw new YamlError(`line ${lines[position].line}: unexpected content after document`);
  return document;
}

const isMapping = value => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Return the scopes a `permissions:` value grants write to (`*` for write-all). */
function writeScopes(permissions) {
  if (permissions === undefined || permissions === null) return [];
  if (typeof permissions === 'string') {
    if (permissions === 'write-all') return ['*'];
    if (permissions === 'read-all' || permissions === '') return [];
    throw new YamlError(`unknown permissions value \`${permissions}\``);
  }
  if (!isMapping(permissions)) throw new YamlError('permissions must be a mapping or read-all/write-all');
  return Object.entries(permissions)
    .filter(([, level]) => {
      if (!['read', 'write', 'none'].includes(level)) throw new YamlError(`unknown permission level \`${level}\``);
      return level === 'write';
    })
    .map(([scope]) => scope);
}

function checkUses(uses, where, failures) {
  if (typeof uses !== 'string') {
    failures.push(`${where}: \`uses\` must be a string`);
    return;
  }
  if (uses.startsWith('./')) return;
  if (uses.startsWith('docker://')) {
    if (!/@sha256:[0-9a-f]{64}$/.test(uses)) failures.push(`${where}: docker action \`${uses}\` is not pinned by sha256 digest`);
    return;
  }
  const match = /^[^@\s]+@([^@\s]+)$/.exec(uses);
  if (!match || !/^[0-9a-f]{40}$/.test(match[1])) failures.push(`${where}: \`${uses}\` is not pinned to a 40-hex commit SHA`);
}

function checkSteps(steps, where, failures) {
  if (steps === undefined) return;
  if (!Array.isArray(steps)) {
    failures.push(`${where}: steps must be a list`);
    return;
  }
  steps.forEach((step, index) => {
    if (!isMapping(step)) {
      failures.push(`${where} step ${index + 1}: step must be a mapping`);
      return;
    }
    const label = `${where} step ${index + 1}${step.name ? ` (${step.name})` : ''}`;
    if (step.uses === undefined) return;
    checkUses(step.uses, label, failures);
    if (typeof step.uses === 'string' && /^actions\/checkout@/i.test(step.uses)) {
      const persist = isMapping(step.with) ? step.with['persist-credentials'] : undefined;
      if (persist !== false && persist !== 'false') failures.push(`${label}: actions/checkout must set \`persist-credentials: false\``);
    }
  });
}

function triggers(on) {
  if (typeof on === 'string') return [on];
  if (Array.isArray(on)) return on.map(String);
  if (isMapping(on)) return Object.keys(on);
  return [];
}

/** Check one parsed workflow; returns the write grants it uses. */
function checkWorkflow(name, workflow, allowlist, failures) {
  const used = [];
  if (!isMapping(workflow)) {
    failures.push(`${name}: workflow is not a mapping`);
    return used;
  }
  if (triggers(workflow.on).includes('pull_request_target')) {
    failures.push(`${name}: \`pull_request_target\` runs untrusted code with a privileged token; use \`pull_request\``);
  }
  if (!Object.prototype.hasOwnProperty.call(workflow, 'permissions')) {
    failures.push(`${name}: missing top-level \`permissions:\` block`);
  } else {
    for (const scope of writeScopes(workflow.permissions)) {
      failures.push(`${name}: top-level permissions grant \`${scope}: write\`; grant write per job on the reviewed allowlist instead`);
    }
  }
  if (!isMapping(workflow.jobs)) {
    failures.push(`${name}: missing \`jobs:\` mapping`);
    return used;
  }
  for (const [jobId, job] of Object.entries(workflow.jobs)) {
    const where = `${name} job ${jobId}`;
    if (!isMapping(job)) {
      failures.push(`${where}: job must be a mapping`);
      continue;
    }
    for (const scope of writeScopes(job.permissions)) {
      const entry = allowlist.find(item => item.workflow === name && item.job === jobId && item.scope === scope);
      if (entry) used.push(entry);
      else failures.push(`${where}: grants \`${scope}: write\` without an entry in tools/governance/workflow-policy.json`);
    }
    if (job.uses !== undefined) checkUses(job.uses, where, failures);
    checkSteps(job.steps, where, failures);
  }
  return used;
}

function listYaml(directory, recursive) {
  if (!existsSync(directory)) return [];
  const found = [];
  for (const entry of readdirSync(directory).sort()) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      if (recursive) found.push(...listYaml(path, true));
    } else if (/\.ya?ml$/.test(entry) && (!recursive || /^action\.ya?ml$/.test(entry))) {
      found.push(path);
    }
  }
  return found;
}

function validatePolicy(policy) {
  if (!isMapping(policy) || !Array.isArray(policy.writePermissionAllowlist) || !isMapping(policy.gradleWrapper)) {
    throw new Error('workflow-policy.json needs `writePermissionAllowlist` and `gradleWrapper`');
  }
  for (const entry of policy.writePermissionAllowlist) {
    for (const key of ['workflow', 'job', 'scope', 'reason']) {
      if (typeof entry?.[key] !== 'string' || !entry[key].trim()) throw new Error(`write allowlist entry needs a non-empty \`${key}\``);
    }
  }
  if (!/^[0-9a-f]{64}$/.test(policy.gradleWrapper.jarSha256 || '')) throw new Error('gradleWrapper.jarSha256 must be 64 lowercase hex');
  return policy;
}

/** Run every rule against a repository root; returns a list of failures. */
function checkRepository(root = ROOT, policy = JSON.parse(readFileSync(POLICY_PATH, 'utf8'))) {
  validatePolicy(policy);
  const failures = [];
  const used = new Set();
  const workflows = listYaml(join(root, '.github', 'workflows'), false);
  if (workflows.length === 0) failures.push('.github/workflows: no workflow files found');
  for (const path of workflows) {
    const name = relative(join(root, '.github', 'workflows'), path);
    try {
      for (const entry of checkWorkflow(name, parseYaml(readFileSync(path, 'utf8')), policy.writePermissionAllowlist, failures)) used.add(entry);
    } catch (caught) {
      if (!(caught instanceof YamlError)) throw caught;
      failures.push(`${name}: cannot parse: ${caught.message}`);
    }
  }
  for (const entry of policy.writePermissionAllowlist) {
    if (!used.has(entry)) failures.push(`workflow-policy.json: unused write allowlist entry ${entry.workflow} ${entry.job} ${entry.scope}`);
  }
  for (const path of listYaml(join(root, '.github', 'actions'), true)) {
    const name = relative(root, path);
    try {
      const action = parseYaml(readFileSync(path, 'utf8'));
      checkSteps(isMapping(action) && isMapping(action.runs) ? action.runs.steps : undefined, name, failures);
    } catch (caught) {
      if (!(caught instanceof YamlError)) throw caught;
      failures.push(`${name}: cannot parse: ${caught.message}`);
    }
  }
  const propertiesPath = join(root, WRAPPER_DIR, 'gradle-wrapper.properties');
  const jarPath = join(root, WRAPPER_DIR, 'gradle-wrapper.jar');
  if (!existsSync(propertiesPath)) failures.push(`${WRAPPER_DIR}/gradle-wrapper.properties is missing`);
  else if (!/^distributionSha256Sum=[0-9a-f]{64}\s*$/m.test(readFileSync(propertiesPath, 'utf8'))) {
    failures.push(`${WRAPPER_DIR}/gradle-wrapper.properties lacks distributionSha256Sum=<64 hex>`);
  }
  if (!existsSync(jarPath)) failures.push(`${WRAPPER_DIR}/gradle-wrapper.jar is missing`);
  else {
    const actual = createHash('sha256').update(readFileSync(jarPath)).digest('hex');
    if (actual !== policy.gradleWrapper.jarSha256) {
      failures.push(`${WRAPPER_DIR}/gradle-wrapper.jar sha256 ${actual} differs from the pinned ${policy.gradleWrapper.jarSha256}`);
    }
  }
  return failures;
}

module.exports = {checkRepository, parseYaml, writeScopes, YamlError};

if (require.main === module) {
  const failures = checkRepository();
  if (failures.length > 0) {
    for (const failure of failures) process.stderr.write(`check-workflows: ${failure}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write('check-workflows: workflows, actions and Gradle wrapper satisfy policy\n');
  }
}
