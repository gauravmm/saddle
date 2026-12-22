#!/usr/bin/env node
// `secrets` gate: run gitleaks (pinned in .github/workflows/ci.yml) over the
// right slice of history. Zero dependencies.
//   - Locally (commit stage): `gitleaks git --staged`, which scans
//     `git diff --staged`, so only what is about to be committed.
//   - In CI: SADDLE_SECRETS_LOG_OPTS must name the commit range (for example
//     `BASE..HEAD`); it is passed to `git log -p` through `--log-opts`. CI
//     without a range fails instead of passing on an empty staged diff.
// Findings are redacted, so secret values never reach the log.
'use strict';

const {spawnSync} = require('node:child_process');

/** Build the gitleaks argument vector for this environment. */
function gitleaksArguments(env) {
  const common = ['git', '--no-banner', '--redact', '--exit-code', '1'];
  const range = (env.SADDLE_SECRETS_LOG_OPTS || '').trim();
  if (range) return [...common, `--log-opts=${range}`, '.'];
  if (env.CI === 'true' || env.GITHUB_ACTIONS === 'true') {
    throw new Error('CI must set SADDLE_SECRETS_LOG_OPTS to the pushed or pull-request commit range');
  }
  return [...common, '--staged', '.'];
}

module.exports = {gitleaksArguments};

if (require.main === module) {
  let argv;
  try {
    argv = gitleaksArguments(process.env);
  } catch (caught) {
    process.stderr.write(`scan-secrets: ${caught.message}\n`);
    process.exit(1);
  }
  process.stdout.write(`scan-secrets: gitleaks ${argv.join(' ')}\n`);
  const result = spawnSync('gitleaks', argv, {stdio: 'inherit'});
  if (result.error) {
    process.stderr.write(`scan-secrets: ${result.error.message}\n`);
    process.exit(1);
  }
  process.exit(result.status ?? 1);
}
