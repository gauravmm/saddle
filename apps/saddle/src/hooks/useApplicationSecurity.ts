import { useCallback, useMemo, useRef } from 'react';
import { Alert } from 'react-native';

import {
  authenticateAppAccess,
  isAppAuthenticationCancellation,
  recordAppAuthenticationFailure,
} from '../services/appAuthentication';

interface ApplicationSecurityOptions {
  biometricForKeys: boolean;
  onBiometricForKeysChange: (enabled: boolean) => void;
  biometricUnavailableTitle: string;
  biometricUnavailableMessage: (error: unknown) => string;
}

/** Owns biometric verification and the biometric-for-keys setting. */
export function useApplicationSecurity(options: ApplicationSecurityOptions) {
  const {
    biometricForKeys,
    onBiometricForKeysChange,
    biometricUnavailableTitle,
    biometricUnavailableMessage,
  } = options;
  const settingChangeInFlightRef = useRef(false);
  const biometricForKeysRef = useRef(biometricForKeys);
  biometricForKeysRef.current = biometricForKeys;

  const verifyBiometric = useCallback(async (): Promise<boolean> => {
    try {
      await authenticateAppAccess();
      return true;
    } catch (error) {
      if (!isAppAuthenticationCancellation(error)) {
        recordAppAuthenticationFailure('biometric-verification-failed', error);
        Alert.alert(
          biometricUnavailableTitle,
          biometricUnavailableMessage(error),
        );
      }
      return false;
    }
  }, [biometricUnavailableMessage, biometricUnavailableTitle]);

  const updateBiometricForKeys = useCallback(
    async (enabled: boolean) => {
      if (settingChangeInFlightRef.current) return;
      settingChangeInFlightRef.current = true;
      try {
        if (await verifyBiometric()) onBiometricForKeysChange(enabled);
      } finally {
        settingChangeInFlightRef.current = false;
      }
    },
    [onBiometricForKeysChange, verifyBiometric],
  );

  const isKeyProtectionEnabled = useCallback(
    () => biometricForKeysRef.current,
    [],
  );

  return useMemo(
    () => ({
      verifyBiometric,
      updateBiometricForKeys,
      isKeyProtectionEnabled,
    }),
    [isKeyProtectionEnabled, updateBiometricForKeys, verifyBiometric],
  );
}
