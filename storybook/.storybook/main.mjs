import { transformWithOxc } from 'vite';
import { resolve } from 'node:path';

const componentsOnly = process.env.COMPONENTS_ONLY === 'true';

export default {
  core: { disableProjectJson: true },
  framework: '@storybook/react-vite',
  stories: componentsOnly
    ? ['../*.stories.jsx']
    : ['../generated/*.stories.jsx', '../*.stories.jsx'],
  staticDirs: componentsOnly
    ? []
    : [{ from: '../generated/public', to: '/captures' }],
  typescript: { reactDocgen: false },
  viteFinal(config) {
    config.resolve ??= {};
    config.plugins = [
      ...(config.plugins ?? []),
      {
        name: 'saddle-slot-jsx',
        enforce: 'pre',
        transform(code, id) {
          if (id.endsWith('/@rn-primitives/slot/dist/index.mjs'))
            return transformWithOxc(code, id + '.jsx');
        },
      },
    ];
    config.resolve.dedupe = ['react', 'react-dom', 'react-native-web'];
    config.resolve.alias = {
      ...config.resolve.alias,
      '@': resolve('../apps/saddle'),
      'react-native': resolve('node_modules/react-native-web/dist/index.js'),
      nativewind: resolve(
        '../node_modules/react-native-css-interop/dist/runtime/web/api.js',
      ),
    };
    return config;
  },
};
