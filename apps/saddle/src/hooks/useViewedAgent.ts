import { useEffect, useState } from 'react';
import { AppState, Platform } from 'react-native';
import type { HostRuntimeConnection } from 'react-native-saddle-ssh';

/** The screen supplies only its foreground, uncovered terminal. Rust owns seen state. */
export function useViewedAgent(
  native: Pick<HostRuntimeConnection, 'setViewedAgent'> | undefined,
  terminalId: string | undefined,
): void {
  // Opening the Android notification shade blurs the window without backgrounding it.
  const [focused, setFocused] = useState(true);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const blur = AppState.addEventListener('blur', () => setFocused(false));
    const focus = AppState.addEventListener('focus', () => setFocused(true));
    return () => {
      blur.remove();
      focus.remove();
    };
  }, []);
  const viewed = focused ? terminalId : undefined;
  useEffect(() => {
    native?.setViewedAgent(viewed);
    return () => native?.setViewedAgent();
  }, [native, viewed]);
}
