const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const path = require('node:path');
const projectBuildDirectories = require('../../tools/builds/project-build-directories.cjs');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);
if (process.env.SADDLE_E2E_COVERAGE === '1') {
  config.cacheVersion += '-e2e-' + require('node:crypto').createHash('sha256')
    .update(require('node:fs').readFileSync(require.resolve('../../tools/governance/e2e-jsx.cjs'))).digest('hex');
}
config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];
config.resolver.assetExts.push('txt');
const existingBlockList = config.resolver.blockList;
config.resolver.blockList = [
  ...(Array.isArray(existingBlockList) ? existingBlockList : existingBlockList ? [existingBlockList] : []),
  ...projectBuildDirectories.map(directory => {
    const absolutePath = path.resolve(workspaceRoot, directory);
    const escapedPath = absolutePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^${escapedPath}[/\\\\]`);
  }),
];

module.exports = withNativeWind(config, { input: './global.css', inlineRem: 16 });
