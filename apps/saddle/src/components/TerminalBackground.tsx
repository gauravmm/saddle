import { Image, StyleSheet, View } from 'react-native';

import { useTerminalScheme } from '../lib/terminalPalette';

export function TerminalBackground({ uri, dimming }: { uri: string | null; dimming: number }) {
  const light = useTerminalScheme() === 'light';
  if (!uri) return null;

  // Fade toward the blend mode's neutral color so 100% restores the canvas.
  return (
    <View
      accessibilityElementsHidden
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { mixBlendMode: light ? 'multiply' : 'screen' }]}
    >
      <Image resizeMode="cover" source={{ uri }} style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: light ? 'white' : 'black', opacity: dimming / 100 }]} />
    </View>
  );
}
