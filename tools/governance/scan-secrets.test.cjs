// Tests for tools/governance/scan-secrets.cjs, run with `node --test`.
'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');

const {gitleaksArguments} = require('./scan-secrets.cjs');

test('locally the staged diff is scanned with redaction', () => {
  const argv = gitleaksArguments({});
  assert.deepEqual(argv, ['git', '--no-banner', '--redact', '--exit-code', '1', '--staged', '.']);
});

test('CI scans the given commit range', () => {
  const argv = gitleaksArguments({CI: 'true', SADDLE_SECRETS_LOG_OPTS: 'abc..def'});
  assert.ok(argv.includes('--log-opts=abc..def'));
  assert.ok(argv.includes('--redact'));
  assert.ok(!argv.includes('--staged'));
});

test('CI without a range fails instead of scanning an empty staged diff', () => {
  assert.throws(() => gitleaksArguments({CI: 'true'}), /SADDLE_SECRETS_LOG_OPTS/);
  assert.throws(() => gitleaksArguments({GITHUB_ACTIONS: 'true', SADDLE_SECRETS_LOG_OPTS: '  '}), /SADDLE_SECRETS_LOG_OPTS/);
});
