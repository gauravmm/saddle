// Storybook does not run Metro's NativeWind JSX transform. Route className
// through the same interop as AppText and AppTextInput for raw RN primitives.
import { createContext, useContext } from 'react';
import {
  ScrollView as WebScrollView,
  Pressable as WebPressable,
  View as WebView,
} from 'react-native-web';
import { cssInterop } from 'nativewind';
export * from 'react-native-web';
export const Pressable = cssInterop(WebPressable, { className: 'style' });
export const View = cssInterop(WebView, { className: 'style' });
export const PreviewScheme = createContext('light');
export const useColorScheme = () => useContext(PreviewScheme);
export const ScrollView = cssInterop(WebScrollView, {
  className: 'style',
  contentContainerClassName: 'contentContainerStyle',
});
