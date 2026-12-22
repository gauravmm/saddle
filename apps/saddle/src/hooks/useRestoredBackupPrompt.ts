import type { TFunction } from 'i18next';
import { useEffect, useEffectEvent, useRef } from 'react';
import { Alert, NativeModules, Platform } from 'react-native';

import { reportBackgroundFailure } from '../services/backgroundOperations';

interface NativeBackup {
  isDeviceBackupPromptPending(): Promise<boolean>;
  setDeviceBackupEnabled(value: boolean): Promise<boolean>;
}

/**
 * After an Android restore, ask once whether this device should back up too.
 * `idle` is false while credentials may be unlocking, so the two prompts never
 * overlap. The native marker clears when a choice is saved; a failed save keeps
 * it, so the question returns at the next launch.
 */
export function useRestoredBackupPrompt(idle: boolean, t: TFunction): void {
  const asked = useRef(false);
  const ask = useEffectEvent((native: NativeBackup) => {
    // Credentials may have started unlocking during the native read.
    if (asked.current || !idle) return;
    asked.current = true;
    const answer = (enabled: boolean) => {
      native.setDeviceBackupEnabled(enabled).catch(() => {
        Alert.alert(t('settings.deviceBackupError'));
      });
    };
    Alert.alert(t('backup.restoredPrompt'), undefined, [
      { text: t('backup.notNow'), style: 'cancel', onPress: () => answer(false) },
      { text: t('backup.turnOn'), onPress: () => answer(true) },
    ]);
  });

  useEffect(() => {
    if (Platform.OS !== 'android' || !idle || asked.current) return;
    const native = NativeModules.HerdrCredentialVault as NativeBackup | undefined;
    if (!native) return;
    reportBackgroundFailure(
      native.isDeviceBackupPromptPending().then(pending => {
        if (pending) ask(native);
      }),
      'device-backup-prompt',
    );
  }, [idle]);
}
