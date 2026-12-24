const fs = require('node:fs');
const path = require('node:path');
const plist = require('@expo/plist').default;
const { version } = require('./app-version.cjs');

// Xcode consumes this build-local plist; the checked-in template has no version.
// Explicit input/output dependencies rerun this when package.json changes.
const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('Usage: node tools/builds/prepare-ios-info-plist.cjs TEMPLATE.plist OUTPUT.plist');
  process.exit(1);
}
const info = plist.parse(fs.readFileSync(input, 'utf8'));
if ('CFBundleShortVersionString' in info) {
  console.error('error: Remove CFBundleShortVersionString from the iOS template; package.json owns the marketing version');
  process.exit(1);
}
info.CFBundleShortVersionString = version;
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, plist.build(info));
console.log(`iOS CFBundleShortVersionString: ${version}`);
