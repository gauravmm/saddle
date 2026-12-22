#!/usr/bin/env node
// Offline check that every relative link in the shared Markdown inventory
// (tools/governance/markdown-inventory.cjs) points at a tracked file or
// directory, and that every `#fragment` into a Markdown file matches a heading
// slug (GitHub style) or an explicit HTML id/name anchor. External URLs are not
// fetched. Fenced code, indented code and inline code are skipped.
// Zero dependencies; lychee --offline --include-fragments runs the same
// inventory in CI as an independent second opinion.
'use strict';

const {spawnSync} = require('node:child_process');
const {existsSync, readFileSync} = require('node:fs');
const {posix, resolve} = require('node:path');

const {markdownInventory} = require('./markdown-inventory.cjs');

const ROOT = resolve(__dirname, '..', '..');

/** Blank fenced/indented code blocks and inline code spans, keeping line structure. */
function stripCode(markdown) {
  const lines = markdown.split('\n');
  let fence = null;
  const kept = lines.map(line => {
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length && /^ {0,3}[`~]+\s*$/.test(line)) fence = null;
      return '';
    }
    if (open) {
      fence = open[1];
      return '';
    }
    return line;
  });
  return kept.join('\n').replace(/(`+)(?:(?!\1)[\s\S])*?\1/g, match => match.replace(/[^\n]/g, ' '));
}

/** GitHub-style heading slug (github-slugger semantics for ordinary text). */
function slug(text) {
  const plain = text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links and images keep their text
    .replace(/<[^>]+>/g, '') // inline HTML tags
    .replace(/[*_~]{1,3}(\S(?:.*?\S)?)[*_~]{1,3}/g, '$1') // emphasis markers
    .replace(/`/g, '');
  return plain.toLowerCase().trim().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-');
}

/** Every anchor a Markdown file defines: heading slugs (with -1, -2 suffixes) and HTML ids. */
function anchors(markdown) {
  const found = new Set();
  const counts = new Map();
  const body = markdown.replace(/^---\n[\s\S]*?\n---\n/, '');
  for (const line of stripCode(body).split('\n')) {
    const heading = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (heading) {
      const base = slug(heading[1]);
      const count = counts.get(base) || 0;
      counts.set(base, count + 1);
      found.add(count === 0 ? base : `${base}-${count}`);
    }
    for (const match of line.matchAll(/<a\s[^>]*\b(?:id|name)=["']([^"']+)["']/gi)) found.add(match[1]);
  }
  return found;
}

/** Link targets in a Markdown document: [{target, line}]. */
function links(markdown) {
  const text = stripCode(markdown.replace(/^---\n[\s\S]*?\n---\n/, match => match.replace(/[^\n]/g, '')));
  const found = [];
  const lineOf = index => text.slice(0, index).split('\n').length;
  // Inline links and images: ](target) or ](<target> "title")
  for (const match of text.matchAll(/\]\(\s*(<[^>]*>|[^\s)]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) {
    found.push({target: match[1].replace(/^<|>$/g, ''), line: lineOf(match.index)});
  }
  // Reference definitions: [label]: target
  for (const match of text.matchAll(/^ {0,3}\[[^\]]+\]:\s*(<[^>]*>|\S+)/gm)) {
    found.push({target: match[1].replace(/^<|>$/g, ''), line: lineOf(match.index)});
  }
  // HTML src/href attributes
  for (const match of text.matchAll(/<(?:a|img|source)\s[^>]*\b(?:href|src)=["']([^"']+)["']/gi)) {
    found.push({target: match[1], line: lineOf(match.index)});
  }
  return found;
}

function trackedSet(root) {
  const result = spawnSync('git', ['ls-files', '-z'], {cwd: root, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024});
  if (result.status !== 0) throw new Error(`git ls-files failed: ${result.stderr}`);
  const files = new Set();
  const directories = new Set(['']);
  for (const path of result.stdout.toString('utf8').split('\0').filter(Boolean)) {
    files.add(path);
    const parts = path.split('/');
    for (let length = 1; length < parts.length; length += 1) directories.add(parts.slice(0, length).join('/'));
  }
  return {files, directories};
}

/** Check the inventory of `root`; returns a list of problem strings. */
function check({root = ROOT, files = markdownInventory(root)} = {}) {
  const tracked = trackedSet(root);
  const anchorCache = new Map();
  const anchorsOf = path => {
    if (!anchorCache.has(path)) anchorCache.set(path, anchors(readFileSync(resolve(root, path), 'utf8')));
    return anchorCache.get(path);
  };
  const problems = [];
  for (const file of files) {
    if (!existsSync(resolve(root, file))) continue; // deleted in the working tree
    for (const {target, line} of links(readFileSync(resolve(root, file), 'utf8'))) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue; // external or mailto:
      const hash = target.indexOf('#');
      const rawPath = hash < 0 ? target : target.slice(0, hash);
      const fragment = hash < 0 ? '' : target.slice(hash + 1);
      let decoded;
      try {
        decoded = decodeURIComponent(rawPath);
      } catch {
        problems.push(`${file}:${line}: malformed link ${target}`);
        continue;
      }
      const resolved = decoded === ''
        ? file
        : posix.normalize(decoded.startsWith('/') ? decoded.slice(1) : posix.join(posix.dirname(file), decoded)).replace(/\/$/, '');
      if (resolved.startsWith('..')) {
        problems.push(`${file}:${line}: ${target} leaves the repository`);
        continue;
      }
      const isFile = tracked.files.has(resolved);
      if (!isFile && !tracked.directories.has(resolved === '.' ? '' : resolved)) {
        problems.push(`${file}:${line}: ${target} -> ${resolved} is not a tracked file or directory`);
        continue;
      }
      if (fragment && isFile && resolved.endsWith('.md') && !anchorsOf(resolved).has(decodeURIComponent(fragment))) {
        problems.push(`${file}:${line}: ${target} -> no heading or anchor #${fragment} in ${resolved}`);
      }
    }
  }
  return problems;
}

function main() {
  const files = markdownInventory(ROOT);
  const problems = check({files});
  for (const problem of problems) process.stderr.write(`${problem}\n`);
  process.stdout.write(`markdown-links: ${files.length} Markdown files, ${problems.length} broken link(s)\n`);
  return problems.length === 0 ? 0 : 1;
}

module.exports = {anchors, check, links, slug, stripCode};

if (require.main === module) {
  process.exitCode = main();
}
