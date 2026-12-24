// Storybook does not run Metro's NativeWind JSX transform. Route className
// through the same interop as AppText and AppTextInput for raw RN primitives.
import { Pressable as WebPressable, View as WebView } from 'react-native-web';
import { cssInterop } from 'nativewind';
export * from 'react-native-web';
export const Pressable = cssInterop(WebPressable, { className: 'style' });
export const View = cssInterop(WebView, { className: 'style' });
