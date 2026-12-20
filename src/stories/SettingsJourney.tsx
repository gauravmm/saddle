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
  fullscreenAppUnlocked: true,
  fullscreenTerminalUnlocked: true,
  customAppBackgroundUnlocked: true,
  customTerminalBackgroundUnlocked: true,
  glassUnlocked: true,
  onAlertsChange: ignore,
  onAgentAlertLevelChange: ignore,
  onStartBackgroundMonitoring: ignoreAsync,
  onPersistentAlertDurationChange: ignore,
  onTestAgentNotification: ignore,
  onTtsChange: ignore,
  onReadAloudWhileLockedChange: ignore,
  onVadSensitivityChange: ignore,
  onBiometricForKeysChange: ignore,
  onBiometricOnResumeChange: ignore,
  onManageGlobalKeychain: ignore,
  onManageKnownHosts: ignore,
  onAppearanceChange: ignore,
  onAppFontSizePercentChange: ignore,
  onFullscreenAppChange: ignore,
  onAppBackgroundImageChange: ignore,
  onAppBackgroundDimmingChange: ignore,
  onAppGlassEnabledChange: ignore,
  onOpenRancher: ignoreAsync,
  onDeveloperOptionsEnabledChange: ignore,
  onDeveloperMembershipStateChange: ignore,
  onLanguageChange: ignore,
  onKeepScreenOnChange: ignore,
  onReopenTerminalOnLaunchChange: ignore,
  onAgentCommandChange: ignore,
  onReverseControlInstructionsChange: ignore,
  onDeleteTerminalHistory: ignore,
  onTerminalPreferencesChange: ignore,
};

export default function SettingsJourney() {
  return (
    <SettingsDetailsProvider>
      <ScrollView
        className="flex-1 bg-background"
        removeClippedSubviews={false}
        showsVerticalScrollIndicator={false}
      >
        {/* Allow scrolling without activating controls during long captures. */}
        <View pointerEvents="none">
          <SettingsSection {...settings} />
        </View>
      </ScrollView>
    </SettingsDetailsProvider>
  );
}
