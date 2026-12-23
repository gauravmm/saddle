import { useEffect, useState } from 'react';
import { DeviceEventEmitter, NativeModules, PixelRatio, Platform } from 'react-native';

type Size = { width: number; height: number; tracking?: boolean; calibrated?: boolean };

// Size the native WebView in physical display pixels. Only the handset preview
// gets a transform, which Android excludes when drawing the source directly.
export function usePresentationSize() {
  const [size, setSize] = useState<Size | null>(null);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const device = NativeModules?.WhipDevice as { presentationSize(): Promise<Size | null> } | undefined;
    if (!device?.presentationSize) return;
    let awaitingSnapshot = true;
    const update = (pixels: Size | null) => {
      awaitingSnapshot = false;
      const density = PixelRatio.get();
      setSize(pixels && {
        width: pixels.width / density,
        height: pixels.height * (pixels.tracking ? 2 : 1) / density,
        tracking: pixels.tracking,
        calibrated: pixels.calibrated,
      });
    };
    const subscription = DeviceEventEmitter.addListener('whipPresentationSize', update);
    device.presentationSize().then((pixels: Size | null) => {
      if (awaitingSnapshot) update(pixels);
    }, () => {
      if (awaitingSnapshot) update(null);
    });
    return () => {
      awaitingSnapshot = false;
      subscription.remove();
    };
  }, []);
  return size;
}
