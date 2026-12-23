import { Platform, type ViewStyle } from 'react-native';

type Size = { width: number; height: number };
type Anchor = 'fit' | 'top' | 'bottom';

// Mark only the foreground content. Android draws this view directly, excluding
// its own phone transform, siblings (controls), and parent (preview outline).
export function presentationId(active: boolean, anchor: Anchor = 'fit') {
  if (!active || Platform.OS !== 'android') return undefined;
  if (anchor === 'top') return 'whip-top-panning-viewport';
  if (anchor === 'bottom') return 'whip-panning-viewport';
  return 'whip-external-viewport';
}

// Keep the transform separate so an animated host can own it across XR changes.
export function fitViewport(canvas: Size, phone: Size, align: 'top' | 'center', maxScale = Infinity) {
  const { width, height } = canvas;
  const scale = Math.max(0.01, Math.min(phone.width / width, phone.height / height, maxScale));
  const frame: ViewStyle = {
    position: 'absolute',
    width,
    height,
    left: (phone.width - width * scale) / 2,
    top: align === 'top' ? 0 : (phone.height - height * scale) / 2,
    transformOrigin: 'top left',
  };
  return { frame, scale };
}
