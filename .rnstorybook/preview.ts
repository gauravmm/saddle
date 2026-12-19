import type { Preview } from '@storybook/react-native';

const preview: Preview = {
  parameters: {
    layout: 'fullscreen',
    noSafeArea: true,
    options: { storySort: { method: 'alphabetical' } },
  },
};

export default preview;
