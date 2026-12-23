import { Image, StyleSheet, View } from 'react-native';

import { useTheme } from '@/src/theme';

interface AppBackgroundProps {
  uri: string | null;
  dimming: number;
}

export function AppBackground({
  uri,
  dimming,
}: AppBackgroundProps) {
  const { colors } = useTheme();

  return (
    <View
      accessibilityElementsHidden
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.canvas }]}
    >
      {uri ? (
        <>
          <Image
            resizeMode="cover"
            source={{ uri }}
            style={StyleSheet.absoluteFill}
          />
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: colors.canvas, opacity: dimming / 100 },
            ]}
          />
        </>
      ) : null}
    </View>
  );
}
