// Controls for tools/governance/check-markdown-links.cjs, run with `node --test`.
'use strict';

const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {mkdirSync, mkdtempSync, rmSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {dirname, join} = require('node:path');
const {test} = require('node:test');

const {anchors, check, slug} = require('./check-markdown-links.cjs');

function checkRepository(files) {
  const root = mkdtempSync(join(tmpdir(), 'markdown-links-'));
  try {
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), {recursive: true});
      writeFileSync(join(root, path), content);
    }
    for (const argv of [['init', '-q'], ['add', '-A']]) assert.equal(spawnSync('git', argv, {cwd: root}).status, 0);
    return check({root, files: Object.keys(files).filter(path => path.endsWith('.md'))});
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
}

test('heading slugs follow GitHub rules', () => {
  assert.equal(slug('2. Proposal 1: P0 Recovery & Staged Governance Gate Architecture'), '2-proposal-1-p0-recovery--staged-governance-gate-architecture');
  assert.equal(slug('`markdown` gate (stage `commit`)'), 'markdown-gate-stage-commit');
  assert.equal(slug('Swift Package Manager for Whip\'s native modules'), 'swift-package-manager-for-whips-native-modules');
  assert.equal(slug('[Linked](x.md) *emphasis* snake_case'), 'linked-emphasis-snake_case');
  assert.deepEqual([...anchors('# A\n## A\n```md\n# not a heading\n```\n<a id="custom"></a>\n')], ['a', 'a-1', 'custom']);
});

test('valid relative links, fragments and directories pass (negative control)', () => {
  const problems = checkRepository({
    'README.md': '# Top\n\nSee [build](docs/build.md#set-up), [here](#top), [dir](tools), <img src="docs/logo.png">, [web](https://example.com/x#y).\n\n[ref]: docs/build.md\n',
    'docs/build.md': '# Build\n\n## Set up\n\nBack to [root](../README.md#top).\n',
    'docs/logo.png': 'png',
    'tools/run.sh': 'echo',
  });
  assert.deepEqual(problems, []);
});

test('missing files, untracked targets and unknown fragments are reported (positive control)', () => {
  const problems = checkRepository({
    'README.md': '# Top\n\n[gone](docs/missing.md) [frag](docs/build.md#nope) [self](#absent) [up](../outside.md)\n\n```md\n[ignored](in-code.md)\n```\n`[also](ignored.md)`\n',
    'docs/build.md': '# Build\n',
  });
  assert.equal(problems.length, 4, problems.join('\n'));
  assert.match(problems.join('\n'), /docs\/missing\.md is not a tracked file/);
  assert.match(problems.join('\n'), /no heading or anchor #nope/);
  assert.match(problems.join('\n'), /no heading or anchor #absent/);
  assert.match(problems.join('\n'), /leaves the repository/);
});
