// Tests for tools/governance/classify-change.cjs, run with `node --test`.
// Fixtures are commits in a throwaway git repository.
'use strict';

const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync, renameSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {dirname, join} = require('node:path');
const {test} = require('node:test');

const {main, parseRaw} = require('./classify-change.cjs');

const RULES = join(__dirname, 'change-classes.json');
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Fixture',
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
};

function git(cwd, ...args) {
  const result = spawnSync('git', args, {cwd, env: GIT_ENV, encoding: 'utf8'});
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

const BASE_FILES = {
  'README.md': '# Saddle\n',
  'package.json': JSON.stringify({name: 'x', version: '1.0.0', scripts: {lint: 'eslint .'}, dependencies: {a: '1.0.0'}}, null, 2),
  'rust/crates/demo/Cargo.toml': '[package]\nname = "demo"\nversion = "0.1.0"\n\n[lints]\nworkspace = true\n\n[dependencies]\nserde = "1"\n',
  'apps/saddle/src/app.ts': 'export const a = 1;\n',
  'rust/crates/demo/src/lib.rs': 'pub fn f() {}\n',
  'tools/check-thing.cjs': 'process.exit(0);\n',
};

/** Build a repo with BASE_FILES committed, apply `change` and commit it. */
function scenario(change, body) {
  const root = mkdtempSync(join(tmpdir(), 'classify-change-'));
  try {
    git(root, 'init', '--quiet', '--initial-branch=main');
    git(root, 'config', 'commit.gpgsign', 'false');
    const write = (path, content) => {
      mkdirSync(dirname(join(root, path)), {recursive: true});
      writeFileSync(join(root, path), content);
    };
    for (const [path, content] of Object.entries(BASE_FILES)) write(path, content);
    git(root, 'add', '-A');
    git(root, 'commit', '--quiet', '-m', 'base');
    change({root, write, remove: path => unlinkSync(join(root, path)), move: (from, to) => {
      mkdirSync(dirname(join(root, to)), {recursive: true});
      renameSync(join(root, from), join(root, to));
    }});
    git(root, 'add', '-A');
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'head');
    return body(root);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}

function classifyIn(root, extra = []) {
  let output = '';
  let errors = '';
  const code = main(['--base', 'HEAD~1', '--head', 'HEAD', '--rules', RULES, '--no-catalog', ...extra], {cwd: root, log: text => (output += text), error: text => (errors += text)});
  return {code, output, errors};
}

const run = (change, extra) => scenario(change, root => classifyIn(root, extra));
const section = (output, klass) => output.split(`### ${klass} `)[1].split('\n###')[0];

test('each class is recognised and unknown paths fail closed to G-engine', () => {
  const result = run(({write}) => {
    write('README.md', '# Saddle docs\n');
    write('apps/saddle/src/app.ts', 'export const a = 2;\n');
    write('package.json', BASE_FILES['package.json'].replace('"1.0.0"\n', '"1.0.1"\n').replace('"a": "1.0.0"', '"a": "1.0.1"'));
    write('tools/check-thing.cjs', 'process.exit(1);\n');
    write('mystery/unknown.txt', 'x\n');
    write('rust/crates/demo/README.md', 'compiled into the crate\n');
  });
  assert.equal(result.code, 0, 'advisory mode exits 0');
  assert.match(section(result.output, 'N'), /`README\.md`/);
  assert.match(section(result.output, 'I'), /`apps\/saddle\/src\/app\.ts`/);
  assert.match(section(result.output, 'I'), /`rust\/crates\/demo\/README\.md`/);
  assert.match(section(result.output, 'G-deps'), /`package\.json`/);
  assert.match(section(result.output, 'G-engine'), /`tools\/check-thing\.cjs`/);
  assert.match(section(result.output, 'G-engine'), /`mystery\/unknown\.txt`/);
});

test('enforce mode returns the decision-table exit codes', () => {
  assert.equal(run(({write}) => write('apps/saddle/src/app.ts', 'export const a = 3;\n'), ['--enforce']).code, 0);
  assert.equal(run(({write}) => write('README.md', 'docs\n'), ['--enforce']).code, 0);
  assert.equal(run(({write}) => write('package.json', BASE_FILES['package.json'].replace('"a": "1.0.0"', '"a": "2.0.0"')), ['--enforce']).code, 2);
  assert.equal(run(({write}) => write('tools/check-thing.cjs', 'process.exit(2);\n'), ['--enforce']).code, 2);
  const mixedWeakening = ({write, remove}) => {
    remove('tools/check-thing.cjs');
    write('apps/saddle/src/app.ts', 'export const a = 4;\n');
  };
  assert.equal(run(mixedWeakening, ['--enforce']).code, 3);
  assert.equal(run(mixedWeakening).code, 0, 'advisory mode never blocks');
  assert.equal(run(({remove}) => remove('tools/check-thing.cjs'), ['--enforce']).code, 2, 'pure G-engine deletion is review, not a mixed block');
});

test('policy-key changes escalate manifests to G-engine', () => {
  const scripts = run(({write}) => write('package.json', BASE_FILES['package.json'].replace('eslint .', 'true')));
  assert.match(section(scripts.output, 'G-engine'), /`package\.json` \(policy keys changed: scripts\)/);
  const lints = run(({write}) => write('rust/crates/demo/Cargo.toml', BASE_FILES['rust/crates/demo/Cargo.toml'].replace('[lints]\nworkspace = true\n', '')));
  assert.match(section(lints.output, 'G-engine'), /Cargo\.toml` \(policy keys changed: \[lints\]\)/);
  const dependency = run(({write}) => write('rust/crates/demo/Cargo.toml', BASE_FILES['rust/crates/demo/Cargo.toml'].replace('serde = "1"', 'serde = "1.0.200"')));
  assert.match(section(dependency.output, 'G-deps'), /Cargo\.toml`/);
});

test('manifest parse failures fail closed with exit 1', () => {
  const json = run(({write}) => write('package.json', '{"scripts": '));
  assert.equal(json.code, 1);
  assert.match(json.errors, /cannot parse package\.json at head/);
  const toml = run(({write}) => write('rust/crates/demo/Cargo.toml', '[package\nname = "demo"\n'));
  assert.equal(toml.code, 1);
  assert.match(toml.errors, /bad table header/);
});

test('a rename reports both the removed and the added path', () => {
  const result = run(({move}) => move('apps/saddle/src/app.ts', 'tools/check-renamed.cjs'));
  assert.match(section(result.output, 'I'), /D `apps\/saddle\/src\/app\.ts`/);
  assert.match(section(result.output, 'G-engine'), /A `tools\/check-renamed\.cjs`/);
});

test('paths with spaces and newlines are parsed and shown unambiguously', () => {
  const result = run(({write}) => {
    write('apps/saddle/src/with space.ts', '// eslint-disable-next-line\nexport {};\n');
    write('apps/saddle/src/new\nline.ts', 'export {};\n');
  });
  assert.equal(result.code, 0);
  assert.match(section(result.output, 'I'), /A `apps\/saddle\/src\/with space\.ts`/);
  assert.match(section(result.output, 'I'), /A "apps\/saddle\/src\/new\\nline\.ts"/);
  assert.match(result.output, /`apps\/saddle\/src\/with space\.ts`:1 \[eslint\]/);
});

test('every suppression family is detected on added I lines only', () => {
  const samples = {
    eslint: ['apps/saddle/src/s.ts', '/* eslint-disable no-console */'],
    typescript: ['apps/saddle/src/t.ts', '// @ts-expect-error legacy'],
    'typescript-ignore': ['apps/saddle/src/u.ts', '// @ts-ignore'],
    rust: ['rust/crates/demo/src/a.rs', '#[allow(dead_code)]'],
    'rust-expect': ['rust/crates/demo/src/b.rs', '#[expect(clippy::unwrap_used)]'],
    'rust-ignore': ['rust/crates/demo/tests/c.rs', '#[ignore = "flaky"]'],
    python: ['tools/tests/test_x.py', 'import os  # noqa: F401'],
    'python-type': ['tools/tests/test_y.py', 'x = 1  # type: ignore'],
    'python-pyright': ['tools/tests/test_z.py', 'x = 1  # pyright: ignore[reportFoo]'],
    kotlin: ['apps/saddle/android/app/src/test/K.kt', '@Suppress("UNCHECKED_CAST")'],
    'kotlin-ignore': ['apps/saddle/android/app/src/test/L.kt', '@Ignore fun t() {}'],
    'test-skip': ['apps/saddle/__tests__/a.test.ts', "test.skip('x', () => {});"],
    'test-only': ['apps/saddle/__tests__/b.test.ts', "describe.only('x', () => {});"],
    'test-xit': ['apps/saddle/__tests__/c.test.ts', "xit('x', () => {});"],
    'test-xdescribe': ['apps/saddle/__tests__/d.test.ts', "xdescribe('x', () => {});"],
  };
  const result = run(({write}) => {
    for (const [path, line] of Object.values(samples)) write(path, `first line\n${line}\n`);
  }, ['--enforce']);
  assert.equal(result.code, 2, 'a new suppression in I requires review');
  for (const [name, [path]] of Object.entries(samples)) {
    const family = name.split('-')[0] === 'test' ? 'test-skip' : name.split('-')[0];
    assert.match(result.output, new RegExp(`\`${path.replace(/[.]/g, '\\.')}\`:2 \\[${family}\\]`), name);
  }
  const removedOnly = scenario(({write}) => write('apps/saddle/src/app.ts', '// eslint-disable-line\nexport const a = 1;\n'), root => {
    git(root, 'commit', '--quiet', '--allow-empty', '-m', 'noop');
    writeFileSync(join(root, 'apps/saddle/src/app.ts'), 'export const a = 1;\n');
    git(root, 'commit', '--quiet', '-am', 'remove suppression');
    return classifyIn(root, ['--enforce']);
  });
  assert.equal(removedOnly.code, 0, 'removing a suppression is not a new suppression');
});

test('symlinks touching protected paths are infrastructure failures under --enforce', () => {
  const change = ({root}) => symlinkSync('../../../tools/check-thing.cjs', join(root, 'apps/saddle/src/link.cjs'));
  const enforced = run(change, ['--enforce']);
  assert.equal(enforced.code, 1);
  assert.match(enforced.output, /symlink "apps\/saddle\/src\/link\.cjs" touches a protected path/);
  assert.equal(run(change).code, 0, 'advisory mode reports without blocking');
});

test('invalid revisions and malformed raw diffs exit 1', () => {
  scenario(() => {}, root => {
    let errors = '';
    const code = main(['--base', 'does-not-exist', '--head', 'HEAD', '--rules', RULES, '--no-catalog'], {cwd: root, log: () => {}, error: text => (errors += text)});
    assert.equal(code, 1);
    assert.match(errors, /not a commit/);
    assert.equal(main(['--head', 'HEAD'], {cwd: root, log: () => {}, error: () => {}}), 1);
  });
  assert.throws(() => parseRaw(Buffer.from(':100644 100644 abcd abcd Q\0path\0')), /cannot parse raw diff record/);
  assert.throws(() => parseRaw(Buffer.from(':100644 100644 abcd abcd R100\0only-one\0')), /missing its path/);
  assert.deepEqual(parseRaw(Buffer.from(':100644 100644 abcd ef01 R090\0old name\0new\nname\0')).map(entry => entry.paths), [['old name', 'new\nname']]);
});

test('paths named by the gate catalog are protected', () => {
  const result = scenario(({write}) => write('apps/saddle/src/gated.ts', 'export {};\n'), root => {
    const catalog = join(root, '..', `${root.split('/').pop()}-catalog.json`);
    writeFileSync(catalog, JSON.stringify({checks: [{steps: [{argv: ['node', 'apps/saddle/src/gated.ts']}]}]}));
    let output = '';
    main(['--base', 'HEAD~1', '--head', 'HEAD', '--rules', RULES, '--catalog', catalog], {cwd: root, log: text => (output += text), error: () => {}});
    rmSync(catalog);
    return output;
  });
  assert.match(section(result, 'G-engine'), /`apps\/saddle\/src\/gated\.ts`/);
});

test('adding a platform divergence exception requires governance review', () => {
  const result = run(({write}) => write('tools/governance/ui-divergence-exceptions.json', '{"screen.tsx":{"reason":"test","declarations":["Screen"]}}'), ['--enforce']);
  assert.match(section(result.output, 'G-engine'), /ui-divergence-exceptions\.json/);
  assert.equal(result.code, 2);
});

test('Herdr exemptions and the layout checker require governance review', () => {
  const result = run(({write}) => {
    write('tools/governance/herdr-api.json', '{}');
    write('tools/testing/journey_layout.py', '# layout checker');
  }, ['--enforce']);
  assert.match(section(result.output, 'G-engine'), /herdr-api\.json/);
  assert.match(section(result.output, 'G-engine'), /journey_layout\.py/);
  assert.equal(result.code, 2);
});
