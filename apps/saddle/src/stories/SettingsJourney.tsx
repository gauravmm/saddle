import { useEffect, useState, type ComponentProps } from 'react';
import { SettingsHeader } from '../components/MoreScreen';
import { ScrollView, View } from 'react-native';

import {
  SettingsDetailsProvider,
  SettingsSection,
  type SettingsSectionProps,
} from '../components/SettingsScreen';
import { defaultDevicePreferences } from '../services/devicePreferences';

const ignore = () => undefined;
const ignoreAsync = () => Promise.resolve();

// Fresh emulator preferences leave all production section cards expanded.
const settings: SettingsSectionProps = {
  ...defaultDevicePreferences,
  terminalPreferences: defaultDevicePreferences.terminal,
  terminalHistory: [],
  globalKeyCount: 0,
  knownHostCount: 0,
  backgroundMonitoringAvailable: false,
  onAlertsChange: ignore,
  onAgentAlertLevelChange: ignore,
  onStartBackgroundMonitoring: ignoreAsync,
  onPersistentAlertDurationChange: ignore,
  onTestAgentNotification: ignore,
  onBiometricForKeysChange: ignore,
  onManageGlobalKeychain: ignore,
  onManageKnownHosts: ignore,
  onAppearanceChange: ignore,
  onAppFontSizePercentChange: ignore,
  onFullscreenAppChange: ignore,
  onAppBackgroundImageChange: ignore,
  onAppBackgroundDimmingChange: ignore,
  onAppGlassEnabledChange: ignore,
  onDeveloperOptionsEnabledChange: ignore,
  onLanguageChange: ignore,
  onKeepScreenOnChange: ignore,
  onReopenTerminalOnLaunchChange: ignore,
  onAgentCommandChange: ignore,
  onDeleteTerminalHistory: ignore,
  onTerminalPreferencesChange: ignore,
};

export default function SettingsJourney(props: ComponentProps<typeof SettingsHeader>) {
  // Two rows appear when their native state arrives, in either order, and the
  // order decides how later heights round to pixels. One new width once both
  // are in lays the page out again from the same state in every recording.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), 1000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <SettingsDetailsProvider>
      <ScrollView
        className="flex-1 bg-background"
        removeClippedSubviews={false}
        showsVerticalScrollIndicator={false}
      >
        <SettingsHeader {...props} />
        {/* Allow scrolling without activating controls during long captures. */}
        <View pointerEvents="none" style={{ marginRight: settled ? 0 : 8 }}>
          <SettingsSection {...settings} />
        </View>
      </ScrollView>
    </SettingsDetailsProvider>
  );
}
