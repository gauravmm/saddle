import { useColorScheme } from 'react-native';
import terminalPalettes from './terminalPalettes.json';

export { terminalPalettes };

// Appearance already applies the user's System / Light / Dark preference.
// The XR viewport composites its transparent terminal over black.
export function useTerminalScheme(xrActive = false): keyof typeof terminalPalettes {
  const scheme = useColorScheme();
  return !xrActive && scheme === 'light' ? 'light' : 'dark';
}

export function terminalThemeClass(scheme: keyof typeof terminalPalettes) {
  return scheme === 'light' ? 'terminal-light' : 'terminal-dark';
}
