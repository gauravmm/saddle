import { view } from './storybook.requires';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LiteUI } from '@storybook/react-native-ui-lite';

export default view.getStorybookUI({
  CustomUIComponent: LiteUI,
  enableWebsockets: false,
  storage: {
    getItem: AsyncStorage.getItem,
    setItem: AsyncStorage.setItem,
  },
});
