#!/usr/bin/env node
// Fails when a tracked (or untracked, non-ignored) .ts/.tsx file is not
// type-checked by any owned TS project. A file counts as covered when it is a
// source file (not from an external library) of the program built from one
// of PROJECTS. No exclusions: generated and declaration files are covered too.
'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '../..');
const PROJECTS = [
  'apps/saddle/tsconfig.json',
  'tools/tsconfig.json',
  'packages/webview-assets/tsconfig.json',
];

function loadProgramFiles(projectPath) {
  const configPath = path.join(ROOT, projectPath);
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) {
    throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
  }
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, path.dirname(configPath));
  if (parsed.errors.length > 0) {
    const text = parsed.errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    throw new Error(`${projectPath}: ${text.join('; ')}`);
  }
  const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
  const files = new Set();
  for (const sourceFile of program.getSourceFiles()) {
    if (program.isSourceFileFromExternalLibrary(sourceFile)) continue;
    files.add(path.resolve(sourceFile.fileName));
  }
  return files;
}

// Tracked files plus untracked, non-ignored ones, so a new file is caught
// before it is staged. Files deleted from the working tree are skipped.
const tracked = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.ts', '*.tsx'],
  { cwd: ROOT, encoding: 'utf8' },
)
  .split('\0')
  .filter((file) => file && fs.existsSync(path.join(ROOT, file)));
if (tracked.length === 0) {
  console.error('check-ts-program-membership: git ls-files returned no TS files');
  process.exit(1);
}

const covered = new Set();
for (const project of PROJECTS) {
  for (const file of loadProgramFiles(project)) covered.add(file);
}

const orphans = tracked.filter((file) => !covered.has(path.resolve(ROOT, file)));
if (orphans.length > 0) {
  console.error(`check-ts-program-membership: ${orphans.length} tracked TS file(s) belong to no project (${PROJECTS.join(', ')}):`);
  for (const file of orphans) console.error(`  ${file}`);
  process.exit(1);
}
console.log(`check-ts-program-membership: ${tracked.length} tracked TS files covered by ${PROJECTS.length} projects`);
