import { addons } from 'storybook/manager-api';

// The generated frame data is read-only. Leave the controls panel available
// for interactive components and experiments.
addons.setConfig({
  layoutCustomisations: {
    showPanel: ({ storyId }, visible) =>
      storyId?.startsWith('journeys--') ? false : visible,
  },
});
