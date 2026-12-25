import { transformWithOxc } from 'vite';
import { resolve } from 'node:path';
import tailwind from 'tailwindcss';
import theme from '../../apps/saddle/tailwind.config.js';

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
    // The measurement frame uses the production utilities, without the
    // Tailwind browser reset or styles leaking into the screenshot viewer.
    config.css = {
      ...config.css,
      postcss: {
        plugins: [
          tailwind({
            ...theme,
            corePlugins: { preflight: false },
            important: '#component-lab',
            safelist: ['dark'],
            content: [
              resolve('../apps/saddle/src/components/ui/*.tsx'),
              resolve(
                '../apps/saddle/src/components/{AgentActionsPopup,SettingsDetails,CollapsibleSectionCard,GlassControls,GlassSurface,SettingsChoiceRow,TerminalSearchBar,TerminalSlashCommands,ComposerUploadRows,FloatingWarningBanner}.tsx',
              ),
              resolve('*.stories.jsx'),
            ],
          }),
          {
            postcssPlugin: 'scope-saddle-palette',
            Rule(rule) {
              if (rule.selector === ':root') rule.selector = '#component-lab';
              if (rule.selector === '.dark:root')
                rule.selector = '#component-lab.dark';
            },
          },
        ],
      },
    };
    config.plugins = [
      ...(config.plugins ?? []),
      {
        name: 'saddle-web-primitives',
        // Production controls use the opaque surface fallback. Never silently
        // simulate a native blur, portal or vibration in a web preview.
        resolveId(source, importer) {
          if (
            source === 'expo-blur' ||
            source === 'react-native-safe-area-context' ||
            source === '@rn-primitives/portal' ||
            source === '../services/interactionFeedback' ||
            (source === './app-ui' &&
              (importer?.endsWith('/CollapsibleSectionCard.tsx') ||
                importer?.endsWith('/AgentActionsPopup.tsx')))
          )
            return resolve('NativeServices.mjs');
        },
        // react-native-svg's web mixin still imports an Android touch sound.
        load(id) {
          if (
            id.endsWith(
              '/react-native-svg/lib/module/fabric/NativeSvgSoundModule.js',
            )
          )
            return 'export default { playTouchSound() {} }';
        },
        enforce: 'pre',
        transform(code, id) {
          if (
            id.endsWith('/@rn-primitives/slot/dist/index.mjs') ||
            id.endsWith('/@rn-primitives/switch/dist/switch.web.mjs')
          )
            return transformWithOxc(code, id + '.jsx');
        },
      },
    ];
    config.resolve.dedupe = ['react', 'react-dom', 'react-native-web'];
    config.resolve.alias = {
      ...config.resolve.alias,
      '@': resolve('../apps/saddle'),
      'react-native': resolve('NativeWeb.jsx'),
      'react-native-svg': resolve(
        '../node_modules/react-native-svg/lib/module/elements.web.js',
      ),
      '@rn-primitives/switch': resolve(
        '../node_modules/@rn-primitives/switch/dist/switch.web.mjs',
      ),
      nativewind: resolve(
        '../node_modules/react-native-css-interop/dist/runtime/web/api.js',
      ),
    };
    return config;
  },
};
