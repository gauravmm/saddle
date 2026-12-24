import { useCallback, useState } from 'react';
import { useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { keyboardViewportOverlap } from '../lib/keyboardGeometry';

export interface SpacesSidebar {
  width: number;
  toggle: () => void;
  hostLabel: string;
  needsAttention: boolean;
}

// The safe-area container already excludes lateral insets. Reserve at least
// 360 for the terminal and scale the list up to the 328 / 960 unfolded layout.
export function useSpacesSidebar() {
  const window = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const keyboardHeight = useKeyboardState(state => state.isVisible ? state.height : 0);
  const [bounds, setBounds] = useState({ width: 0, height: 0, y: 0 });
  const onLayout = useCallback(({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    const { width, height, y } = layout;
    setBounds({ width, height, y });
  }, []);
  const [collapsed, setCollapsed] = useState(false);
  const toggle = useCallback(() => setCollapsed(value => !value), []);

  // Use the window height for posture. A resizing keyboard may shorten the
  // container, but should never reflow the terminal horizontally.
  const width = Math.min(window.width, bounds.width);
  const available = width >= 640 && window.height - top - bottom >= 480;
  const sidebarWidth = available && !collapsed
    ? Math.min(328, Math.max(280, Math.round(width * 328 / 960)))
    : 0;
  const overlap = keyboardViewportOverlap(keyboardHeight, window.height, bounds.y, bounds.height);
  return {
    onLayout,
    sidebarWidth,
    toggleSidebar: available ? toggle : undefined,
    // HerdScreen accounts for the bottom inset in its list padding.
    sidebarStyle: { width: sidebarWidth, paddingBottom: Math.max(0, overlap - bottom) },
  };
}
