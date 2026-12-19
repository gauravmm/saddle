const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const { withStorybook } = require('@storybook/react-native/metro/withStorybook');
const path = require('node:path');
const projectBuildDirectories = require('./scripts/project-build-directories.cjs');

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('txt');
const existingBlockList = config.resolver.blockList;
config.resolver.blockList = [
  ...(Array.isArray(existingBlockList) ? existingBlockList : existingBlockList ? [existingBlockList] : []),
  ...projectBuildDirectories.map(directory => {
    const absolutePath = path.resolve(__dirname, directory);
    const escapedPath = absolutePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^${escapedPath}[/\\\\]`);
  }),
];

const storybookEnabled = process.env.EXPO_PUBLIC_WHIP_XR_STORYBOOK === 'true';
if (storybookEnabled) {
  process.env.STORYBOOK_DISABLE_TELEMETRY = 'true';
  const storybookOptionalBottomSheet = path.resolve(
    path.dirname(require.resolve('@storybook/react-native')),
    'optional-peers/bottom-sheet.js',
  );
  const resolveRequest = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, moduleName, platform) => {
    // Stub Storybook's optional peer wrapper. Stubbing the dependency itself
    // produces { module: {} }, which makes text controls call a missing hook.
    if (moduleName === './optional-peers/bottom-sheet.js' &&
        path.resolve(path.dirname(context.originModulePath), moduleName) === storybookOptionalBottomSheet) {
      return { type: 'empty' };
    }
    return (resolveRequest ?? context.resolveRequest)(context, moduleName, platform);
  };
}

module.exports = withStorybook(withNativeWind(config, { input: './global.css', inlineRem: 16 }), {
  configPath: path.join(__dirname, '.rnstorybook'),
  enabled: storybookEnabled,
  docTools: false,
  liteMode: true,
});
