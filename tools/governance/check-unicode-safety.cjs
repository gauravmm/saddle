#!/usr/bin/env node
// Targeted Unicode safety over every tracked text file (`git ls-files -z`).
// Zero dependencies. Policy (GOVERNANCE.md section 4, markdown-hygiene skill):
//
// 1. Hard block everywhere: bidi controls U+202A-U+202E, U+2066-U+2069,
//    U+200E, U+200F, U+061C (Trojan Source, CVE-2021-42574) and the invisible
//    U+200B (zero-width space), U+2060 (word joiner) and U+FEFF. A leading BOM
//    (U+FEFF at byte 0) is rejected too: no tracked text file has one, and
//    every toolchain here (Node, tsc, rustc, Gradle, Python, YAML) reads UTF-8
//    without it.
// 2. ZWJ/ZWNJ (U+200D, U+200C) are allowed: UTS #51 emoji sequences and script
//    shaping need them.
// 3. Smart quotes (U+2018, U+2019, U+201C, U+201D) are flagged only in
//    syntactic positions of source and config files: after comments and ASCII
//    string literals are removed, an opening quote preceded by `= ( [ { , : ;`
//    or a closing quote followed by `) ] } , ;`. That is the shape of a quote
//    an editor "smartened" into a string delimiter. Apostrophes in words, JSX
//    text, comments, string contents, Markdown, XML resources and locale files
//    are never flagged.
//
// Exceptions live in tools/governance/unicode-allowlist.json as reviewed
// {path, codepoint, reason} entries; an entry that no longer matches fails.
//
// Binary files are skipped: a known binary extension, or a NUL byte in the
// first 8 KiB. Any other file must be valid UTF-8.
'use strict';

const {spawnSync} = require('node:child_process');
const {existsSync, readFileSync} = require('node:fs');
const {extname, join, posix, resolve} = require('node:path');

const ROOT = resolve(__dirname, '..', '..');
const ALLOWLIST_PATH = join(__dirname, 'unicode-allowlist.json');

const BLOCKED = new Map([
  [0x061c, 'ARABIC LETTER MARK (bidi)'],
  [0x200b, 'ZERO WIDTH SPACE'],
  [0x200e, 'LEFT-TO-RIGHT MARK (bidi)'],
  [0x200f, 'RIGHT-TO-LEFT MARK (bidi)'],
  [0x202a, 'LEFT-TO-RIGHT EMBEDDING (bidi)'],
  [0x202b, 'RIGHT-TO-LEFT EMBEDDING (bidi)'],
  [0x202c, 'POP DIRECTIONAL FORMATTING (bidi)'],
  [0x202d, 'LEFT-TO-RIGHT OVERRIDE (bidi)'],
  [0x202e, 'RIGHT-TO-LEFT OVERRIDE (bidi)'],
  [0x2060, 'WORD JOINER'],
  [0x2066, 'LEFT-TO-RIGHT ISOLATE (bidi)'],
  [0x2067, 'RIGHT-TO-LEFT ISOLATE (bidi)'],
  [0x2068, 'FIRST STRONG ISOLATE (bidi)'],
  [0x2069, 'POP DIRECTIONAL ISOLATE (bidi)'],
  [0xfeff, 'ZERO WIDTH NO-BREAK SPACE / BOM'],
]);
const BLOCKED_PATTERN = new RegExp(`[${[...BLOCKED.keys()].map(cp => `\\u{${cp.toString(16)}}`).join('')}]`, 'gu');

const OPENING_QUOTES = '\u2018\u201C';
const CLOSING_QUOTES = '\u2019\u201D';

const BINARY_EXTENSIONS = new Set([
  '.a', '.aab', '.apk', '.bin', '.bmp', '.dylib', '.f32', '.gif', '.gz', '.ico', '.jar', '.jpeg', '.jpg', '.keystore', '.mp3', '.mp4',
  '.otf', '.pdf', '.png', '.so', '.ttf', '.wasm', '.webp', '.woff', '.woff2', '.zip',
]);

// Lexer families for smart-quote scoping. Files not listed are not scanned for
// smart quotes (Markdown, XML/HTML/SVG resources, plain text, fixtures).
const C_FAMILY = new Set(['.c', '.cc', '.cjs', '.cpp', '.cts', '.gradle', '.h', '.hpp', '.java', '.js', '.jsx', '.kt', '.kts', '.m', '.mjs', '.mm', '.mts', '.rs', '.swift', '.ts', '.tsx']);
const HASH_FAMILY = new Set(['.bash', '.py', '.sh', '.toml', '.yaml', '.yml', '.zsh']);
const JSON_FAMILY = new Set(['.json', '.jsonc']);
const HASH_BASENAMES = new Set(['Gemfile', 'Podfile', 'CMakeLists.txt']);
// UI copy lives here; smart quotes are deliberate typography.
const SMART_QUOTE_EXEMPT_PREFIXES = ['apps/saddle/src/locales/'];

function codepointLabel(cp) {
  return `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
}

function lexerFamily(path) {
  const base = posix.basename(path);
  const extension = extname(base).toLowerCase();
  if (SMART_QUOTE_EXEMPT_PREFIXES.some(prefix => path.startsWith(prefix))) return null;
  if (C_FAMILY.has(extension)) return {kind: 'c', backtick: /\.[cm]?[jt]sx?$/.test(base), rust: extension === '.rs'};
  if (HASH_FAMILY.has(extension) || HASH_BASENAMES.has(base)) return {kind: 'hash', triple: extension === '.py'};
  if (JSON_FAMILY.has(extension)) return {kind: 'json'};
  return null;
}

/**
 * Replace comments and ASCII string literals with spaces (keeping newlines and
 * offsets) so only code remains. Unterminated single-line strings blank the
 * rest of their line: a misparse can only hide findings, never invent them.
 */
function maskNonCode(text, family) {
  const out = text.split('');
  const blank = (start, end) => {
    for (let index = start; index < end && index < out.length; index += 1) if (out[index] !== '\n') out[index] = ' ';
  };
  const lineEnd = from => {
    const end = text.indexOf('\n', from);
    return end < 0 ? text.length : end;
  };
  // Scan a quoted literal starting at `start` (the opening delimiter); returns the index after it.
  const scanQuoted = (start, delimiter, multiline) => {
    let index = start + delimiter.length;
    while (index < text.length) {
      if (text[index] === '\\') index += 2;
      else if (text.startsWith(delimiter, index)) return index + delimiter.length;
      else if (text[index] === '\n' && !multiline) return index;
      else index += 1;
    }
    return text.length;
  };
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    let end = -1;
    if (family.kind !== 'hash' && char === '/' && next === '/') end = lineEnd(index);
    else if (family.kind !== 'hash' && char === '/' && next === '*') {
      const close = text.indexOf('*/', index + 2);
      end = close < 0 ? text.length : close + 2;
    } else if (family.kind === 'hash' && char === '#') end = lineEnd(index);
    else if (family.kind === 'hash' && family.triple && (text.startsWith('"""', index) || text.startsWith("'''", index))) {
      end = scanQuoted(index, text.slice(index, index + 3), true);
    } else if (family.rust && char === 'r' && /^r#*"/.test(text.slice(index, index + 8)) && !/[A-Za-z0-9_]/.test(text[index - 1] || '')) {
      const hashes = /^r(#*)"/.exec(text.slice(index))[1];
      const close = text.indexOf(`"${hashes}`, index + hashes.length + 2);
      end = close < 0 ? text.length : close + hashes.length + 1;
    } else if (char === '"') end = scanQuoted(index, '"', family.rust || family.kind === 'hash');
    else if (char === "'" && family.rust) {
      // Rust: a char literal, otherwise a lifetime or label (leave it).
      const literal = /^'(?:\\(?:u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{2}|.)|[^\\'\n])'/u.exec(text.slice(index, index + 16));
      if (literal) end = index + literal[0].length;
    } else if (char === "'" && family.kind !== 'json') end = scanQuoted(index, "'", family.kind === 'hash');
    else if (char === '`' && family.backtick) end = scanQuoted(index, '`', true);
    if (end > index) {
      blank(index, end);
      index = end;
    } else index += 1;
  }
  return out.join('');
}

/** Syntactic smart quotes in masked code: [{offset, codepoint}]. */
function findSyntacticSmartQuotes(text, family) {
  const code = maskNonCode(text, family);
  const findings = [];
  for (let index = 0; index < code.length; index += 1) {
    const char = code[index];
    if (OPENING_QUOTES.includes(char)) {
      let before = index - 1;
      while (before >= 0 && (code[before] === ' ' || code[before] === '\t')) before -= 1;
      if (before >= 0 && '=([{,:;'.includes(code[before])) findings.push({offset: index, codepoint: char.codePointAt(0)});
    } else if (CLOSING_QUOTES.includes(char)) {
      let after = index + 1;
      while (after < code.length && (code[after] === ' ' || code[after] === '\t')) after += 1;
      if (after < code.length && ')]},;'.includes(code[after])) findings.push({offset: index, codepoint: char.codePointAt(0)});
    }
  }
  return findings;
}

function lineAndColumn(text, offset) {
  const before = text.slice(0, offset);
  const line = before.split('\n').length;
  return {line, column: offset - before.lastIndexOf('\n')};
}

function isBinary(path, bytes) {
  if (BINARY_EXTENSIONS.has(extname(path).toLowerCase())) return true;
  return bytes.subarray(0, 8192).includes(0);
}

/** Scan one file's bytes. Returns findings [{path, line, column, codepoint, kind}]. */
function scanFile(path, bytes) {
  if (isBinary(path, bytes)) return [];
  let text;
  try {
    text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  } catch {
    return [{path, line: 0, column: 0, codepoint: null, kind: 'not valid UTF-8 (add a binary extension if it is binary)'}];
  }
  const findings = [];
  for (const match of text.matchAll(BLOCKED_PATTERN)) {
    const cp = match[0].codePointAt(0);
    const kind = cp === 0xfeff && match.index === 0 ? 'leading BOM' : BLOCKED.get(cp);
    findings.push({path, ...lineAndColumn(text, match.index), codepoint: cp, kind});
  }
  const family = lexerFamily(path);
  if (family) {
    for (const {offset, codepoint} of findSyntacticSmartQuotes(text, family)) {
      findings.push({path, ...lineAndColumn(text, offset), codepoint, kind: 'smart quote in code syntax'});
    }
  }
  return findings;
}

function trackedFiles(root) {
  const result = spawnSync('git', ['ls-files', '-z'], {cwd: root, encoding: 'buffer', maxBuffer: 256 * 1024 * 1024});
  if (result.status !== 0) throw new Error(`git ls-files failed: ${result.stderr}`);
  return result.stdout.toString('utf8').split('\0').filter(Boolean);
}

function loadAllowlist(path) {
  if (!existsSync(path)) return [];
  const data = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(data.entries)) throw new Error(`${path}: \`entries\` must be an array`);
  return data.entries.map((entry, index) => {
    const valid = entry && typeof entry.path === 'string' && /^U\+[0-9A-F]{4,6}$/.test(entry.codepoint || '') && typeof entry.reason === 'string' && entry.reason.trim();
    if (!valid) throw new Error(`${path}: entry ${index} needs path, codepoint (U+XXXX) and a non-empty reason`);
    return entry;
  });
}

/** Check a repository; returns {violations, staleAllowlist, scanned}. */
function check({root = ROOT, allowlistPath = ALLOWLIST_PATH} = {}) {
  const allowlist = loadAllowlist(allowlistPath);
  const used = new Set();
  const violations = [];
  let scanned = 0;
  for (const path of trackedFiles(root)) {
    const absolute = join(root, path);
    if (!existsSync(absolute)) continue; // deleted in the working tree
    let bytes;
    try {
      bytes = readFileSync(absolute);
    } catch {
      continue; // directory (submodule) or unreadable special file
    }
    scanned += 1;
    for (const finding of scanFile(path, bytes)) {
      const label = finding.codepoint === null ? null : codepointLabel(finding.codepoint);
      const entry = allowlist.findIndex(item => item.path === path && item.codepoint === label);
      if (entry >= 0) used.add(entry);
      else violations.push(finding);
    }
  }
  const staleAllowlist = allowlist.filter((_, index) => !used.has(index));
  return {violations, staleAllowlist, scanned};
}

function main() {
  const {violations, staleAllowlist, scanned} = check();
  for (const v of violations) {
    const where = v.line ? `${v.path}:${v.line}:${v.column}` : v.path;
    process.stderr.write(`${where}: ${v.codepoint === null ? '' : `${codepointLabel(v.codepoint)} `}${v.kind}\n`);
  }
  for (const entry of staleAllowlist) {
    process.stderr.write(`unicode-allowlist.json: stale entry ${entry.path} ${entry.codepoint} no longer matches; remove it\n`);
  }
  const failed = violations.length + staleAllowlist.length;
  process.stdout.write(`unicode-safety: ${scanned} tracked files, ${violations.length} violation(s), ${staleAllowlist.length} stale allowlist entr${staleAllowlist.length === 1 ? 'y' : 'ies'}\n`);
  return failed === 0 ? 0 : 1;
}

module.exports = {check, codepointLabel, findSyntacticSmartQuotes, lexerFamily, maskNonCode, scanFile};

if (require.main === module) {
  process.exitCode = main();
}
