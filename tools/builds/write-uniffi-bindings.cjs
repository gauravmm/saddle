#!/usr/bin/env node
// Regenerate the four tracked UniFFI binding files in place, with exactly the
// generator, flags, Prettier pass and instrumentation that
// tools/governance/check-uniffi-bindings.cjs verifies (it shares that script's `generate`).
// rust/build-android.sh and rust/build-ios.sh call this after their cargo build.
//
// Usage: node tools/builds/write-uniffi-bindings.cjs [<libwhip_ssh.a>]
//   With no library, a host release build of saddle-ssh is used, as the check does.
// Exit 0 on success, 1 on failure, 2 when a required tool is missing.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { BINDINGS, MissingTool, generate, moduleDirectory } = require('../governance/check-uniffi-bindings.cjs');

function main(argv) {
  if (argv.length > 1) {
    console.error('Usage: node tools/builds/write-uniffi-bindings.cjs [<libwhip_ssh.a>]');
    return 2;
  }
  const library = argv.length ? path.resolve(argv[0]) : undefined;
  if (library !== undefined && !fs.existsSync(library)) {
    console.error(`UniFFI bindings: ${library} does not exist`);
    return 1;
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'whip-uniffi-bindings-'));
  try {
    const output = generate(scratch, library);
    for (const binding of BINDINGS) {
      const fresh = path.join(output[binding.kind], binding.name);
      if (!fs.existsSync(fresh)) throw new Error(`the generator did not produce ${binding.name}`);
      fs.copyFileSync(fresh, path.join(moduleDirectory, binding.tracked));
    }
    console.log(`UniFFI bindings: wrote all ${BINDINGS.length} tracked files.`);
    return 0;
  } catch (error) {
    if (error instanceof MissingTool) {
      console.error(`UniFFI bindings: MISSING TOOL: ${error.message}`);
      return 2;
    }
    console.error(`UniFFI bindings: ${error.message}`);
    return 1;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

process.exitCode = main(process.argv.slice(2));
