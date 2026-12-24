const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { getConfig } = require('expo/config');
const { IOSConfig } = require('expo/config-plugins');
const plist = require('@expo/plist').default;
const { version, assertVersion } = require('../builds/app-version.cjs');

const root = path.resolve(__dirname, '../..');
const appRoot = path.join(root, 'apps/saddle');
const iosRoot = path.join(appRoot, 'ios');
// The root package.json owns the version; the workspace copy must not drift.
assertVersion(require('../../apps/saddle/package.json').version, 'apps/saddle/package.json version');
const { exp } = getConfig(appRoot);
const staticConfig = require('../../apps/saddle/app.json').expo;
for (const config of [staticConfig, staticConfig.ios, staticConfig.android]) {
  assert(!Object.hasOwn(config || {}, 'version'), 'Keep marketing versions in package.json, not app.json');
}
assertVersion(exp.version, 'Expo version');
assertVersion((exp.ios && exp.ios.version) || exp.version, 'Expo iOS version');
assertVersion((exp.android && exp.android.version) || exp.version, 'Expo Android version');
assert(!(exp.ios && exp.ios.infoPlist && exp.ios.infoPlist.CFBundleShortVersionString), 'Remove the Expo Info.plist marketing version override');

const template = plist.parse(fs.readFileSync(path.join(iosRoot, 'HerdR/Info.plist'), 'utf8'));
assert(!Object.hasOwn(template, 'CFBundleShortVersionString'), 'The iOS template must not hard-code a marketing version');
const project = IOSConfig.XcodeUtils.getPbxproj(appRoot);
const preparePhases = Object.values(project.hash.project.objects.PBXShellScriptBuildPhase || {})
  .filter(phase => phase && phase.name && IOSConfig.XcodeUtils.unquote(phase.name) === 'Prepare app Info.plist');
assert.equal(preparePhases.length, 1, 'Expected one "Prepare app Info.plist" Xcode build phase');
const [preparePhase] = preparePhases;
const resolveSourceRoot = value => path.resolve(iosRoot, IOSConfig.XcodeUtils.unquote(value).replace(/^\$\(SRCROOT\)\//, ''));
for (const input of preparePhase.inputPaths) {
  assert(fs.existsSync(resolveSourceRoot(input)), `Xcode Info.plist phase input is missing: ${IOSConfig.XcodeUtils.unquote(input)}`);
}
for (const required of ['package.json', 'tools/builds/app-version.cjs', 'tools/builds/prepare-ios-info-plist.cjs']) {
  assert(
    preparePhase.inputPaths.some(input => resolveSourceRoot(input) === path.join(root, required)),
    `Xcode Info.plist phase must declare ${required} as an input`,
  );
}
assert(
  IOSConfig.XcodeUtils.unquote(preparePhase.shellScript).includes('$SRCROOT/../../../tools/builds/prepare-ios-info-plist.cjs'),
  'Xcode Info.plist phase must run tools/builds/prepare-ios-info-plist.cjs',
);
const configs = Object.values(project.pbxXCBuildConfigurationSection()).filter(value => value.buildSettings);
for (const { name, buildSettings } of configs) {
  assert(!Object.hasOwn(buildSettings, 'MARKETING_VERSION'), `${name}: remove MARKETING_VERSION; package.json owns it`);
  assert(!Object.hasOwn(buildSettings, 'INFOPLIST_KEY_CFBundleShortVersionString'), `${name}: remove the marketing version override`);
  if (buildSettings.INFOPLIST_FILE) {
    assert.equal(IOSConfig.XcodeUtils.unquote(buildSettings.INFOPLIST_FILE), '$(DERIVED_FILE_DIR)/Whip-Info.plist');
  }
}
console.log(`App version configuration: ${version} (Expo and iOS); run :app:checkAppVersion to evaluate Android`);
