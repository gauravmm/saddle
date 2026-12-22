// Controls for tools/governance/check-unicode-safety.cjs, run with `node --test`.
// Every dangerous code point is written as an escape and materialised into a
// throwaway repository at test time, so this file itself stays clean.
'use strict';

const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {mkdirSync, mkdtempSync, rmSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {dirname, join} = require('node:path');
const {test} = require('node:test');

const {check, scanFile} = require('./check-unicode-safety.cjs');

const RLO = '\u202E';
const LRI = '\u2066';
const PDI = '\u2069';
const ZWSP = '\u200B';
const WJ = '\u2060';
const BOM = '\uFEFF';
const ZWJ = '\u200D';
const ZWNJ = '\u200C';
const LDQ = '\u201C';
const RDQ = '\u201D';
const RSQ = '\u2019';

/** Build a git repository holding `files` ({path: string | Buffer}) and run the check over it. */
function checkRepository(files, allowlist = {entries: []}) {
  const root = mkdtempSync(join(tmpdir(), 'unicode-safety-'));
  try {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), {recursive: true});
      writeFileSync(join(root, path), content);
    }
    const allowlistPath = join(root, 'allowlist.json');
    writeFileSync(allowlistPath, JSON.stringify(allowlist));
    for (const argv of [['init', '-q'], ['add', '-A']]) {
      assert.equal(spawnSync('git', argv, {cwd: root}).status, 0);
    }
    return check({root, allowlistPath});
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}

const kinds = (path, text) => scanFile(path, Buffer.from(text, 'utf8')).map(finding => finding.kind);

test('Trojan Source bidi controls are rejected (positive control)', () => {
  // The CVE-2021-42574 "commenting-out" shape: the comment visually closes early.
  const trojan = `const isAdmin = false;\n/*${RLO} } ${LRI}if (isAdmin)${PDI} ${LRI} begin admins only */\nconsole.log('admin');\n`;
  const {violations} = checkRepository({'src/trojan.js': trojan, 'docs/note.md': `prose ${RLO} here\n`});
  const found = violations.map(v => `${v.path}:${v.line}:${v.kind}`);
  assert.ok(found.includes('src/trojan.js:2:RIGHT-TO-LEFT OVERRIDE (bidi)'), found.join('\n'));
  assert.ok(found.includes('src/trojan.js:2:LEFT-TO-RIGHT ISOLATE (bidi)'));
  assert.ok(found.includes('src/trojan.js:2:POP DIRECTIONAL ISOLATE (bidi)'));
  assert.ok(found.includes('docs/note.md:1:RIGHT-TO-LEFT OVERRIDE (bidi)'), 'blocked in Markdown too');
});

test('ordinary RTL text without control characters passes (negative control)', () => {
  assert.deepEqual(kinds('src/locales/he.ts', "export const he = {hello: 'שלום', ar: 'مرحبا'};\n"), []);
});

test('zero-width space, word joiner and BOM are rejected anywhere (positive control)', () => {
  assert.deepEqual(kinds('a.ts', `const a${ZWSP}b = 1;\n`), ['ZERO WIDTH SPACE']);
  assert.deepEqual(kinds('a.md', `no${WJ}break\n`), ['WORD JOINER']);
  assert.deepEqual(kinds('a.json', `{"a": 1}${BOM}\n`), ['ZERO WIDTH NO-BREAK SPACE / BOM']);
  assert.deepEqual(kinds('a.json', `${BOM}{"a": 1}\n`), ['leading BOM']);
});

test('ZWJ emoji sequences and ZWNJ shaping are allowed (negative control)', () => {
  const family = `\u{1F468}${ZWJ}\u{1F469}${ZWJ}\u{1F467}`;
  assert.deepEqual(kinds('src/emoji.test.ts', `expect(width('${family}')).toBe(2);\n`), []);
  assert.deepEqual(kinds('src/fa.ts', `const word = 'می${ZWNJ}خواهم';\n`), []);
});

test('smart quotes used as code delimiters are rejected (positive control)', () => {
  assert.deepEqual(kinds('a.ts', `const label = ${LDQ}Save${RDQ};\n`), ['smart quote in code syntax', 'smart quote in code syntax']);
  assert.deepEqual(kinds('config.yml', `name: ${LDQ}build${RDQ}\n`), ['smart quote in code syntax']);
  assert.deepEqual(kinds('lib.rs', `call(${LDQ}x${RDQ});\n`).length, 2);
  assert.deepEqual(kinds('script.sh', `VALUE=${LDQ}on${RDQ}\n`), ['smart quote in code syntax']);
});

test('smart quotes in prose, strings, comments, JSX text and locales pass (negative control)', () => {
  assert.deepEqual(kinds('docs/guide.md', `Use ${LDQ}Save${RDQ}; it${RSQ}s fine.\n`), []);
  assert.deepEqual(kinds('a.ts', `// He said: ${LDQ}go${RDQ}, then left\nconst copy = 'Couldn${RSQ}t load: ${LDQ}x${RDQ}';\n`), []);
  assert.deepEqual(kinds('a.tsx', `const v = <Text>Couldn${RSQ}t load this page</Text>;\n`), []);
  assert.deepEqual(kinds('lib.rs', `fn f<'a>(x: &'a str) -> char { let s = "it${RSQ}s (${LDQ}x${RDQ})"; 'c' }\n`), []);
  assert.deepEqual(kinds('apps/saddle/src/locales/en.ts', `export default {a: ${LDQ}x${RDQ},};\n`), []);
  assert.deepEqual(kinds('schema.json', `{"description": "this machine${RSQ}s shell: ${LDQ}x${RDQ}"}\n`), []);
});

test('binary files are skipped and invalid UTF-8 text is reported', () => {
  const pngLike = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0]), Buffer.from(RLO, 'utf8')]);
  assert.deepEqual(scanFile('image.png', pngLike), []);
  assert.deepEqual(scanFile('blob.dat', pngLike), [], 'NUL byte marks binary');
  assert.match(scanFile('latin1.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]))[0].kind, /not valid UTF-8/);
});

test('reviewed allowlist entries suppress exactly one (path, code point); stale entries fail', () => {
  const files = {'fixtures/bidi.txt': `x${RLO}y\n`, 'other.txt': `x${RLO}y\n`};
  const entries = [
    {path: 'fixtures/bidi.txt', codepoint: 'U+202E', reason: 'Trojan Source fixture'},
    {path: 'missing.txt', codepoint: 'U+200B', reason: 'stale'},
  ];
  const {violations, staleAllowlist} = checkRepository(files, {entries});
  assert.deepEqual(violations.map(v => v.path), ['other.txt']);
  assert.deepEqual(staleAllowlist.map(entry => entry.path), ['missing.txt']);
  assert.throws(() => checkRepository(files, {entries: [{path: 'other.txt', codepoint: 'U+202E'}]}), /reason/);
});
