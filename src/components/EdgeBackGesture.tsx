import { View, type ViewProps } from 'react-native';

export function EdgeBackGesture({
  children, enabled: _enabled = true, onBack: _onBack, preferWebHistory: _preferWebHistory = false,
  rearmOnBack: _rearmOnBack = true, ...viewProps
}: ViewProps & {
  enabled?: boolean;
  onBack: () => void;
  preferWebHistory?: boolean;
  rearmOnBack?: boolean;
}) {
  return <View {...viewProps}>{children}</View>;
}
