import { KeyboardAwareScrollView as ScrollView } from 'react-native-keyboard-controller';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import { memo } from 'react';
import { useCommittedCallbacks } from '../hooks/useCommittedCallbacks';
import { Pressable, View } from 'react-native';

import { useTranslation } from 'react-i18next';

import { AboutSection } from './AboutScreen';
import { DownloadsSetting } from './DownloadsSetting';
import { AppLogsSection } from './AppLogsScreen';
import {
  SettingsDetailsProvider,
  SettingsSection,
  type SettingsSectionProps,
} from './SettingsScreen';
import { GlassSurface } from './GlassSurface';
import { Icon } from './ui/icon';
import { Text } from './ui/text';

type Props = SettingsSectionProps & {
  onOpenLicenses: () => void;
  onBack?: () => void;
};

export function MoreScreen(props: Props) {
  return <MoreScreenContent {...useCommittedCallbacks(props)} />;
}

const MoreScreenContent = memo(function MoreContent(props: Props) {
  const { t } = useTranslation();
  return (
    <SettingsDetailsProvider>
      <ScrollView className="flex-1">
        <GlassSurface className="flex-row items-center gap-3 border-b border-border/60 px-4 py-4">
          {props.onBack ? (
            <Pressable
              accessibilityLabel={t('common.back')}
              accessibilityRole="button"
              className="size-10 items-center justify-center rounded-full"
              onPress={props.onBack}
            >
              <Icon as={ArrowLeft} size={20} />
            </Pressable>
          ) : null}
          <Text className="text-[22px] font-semibold leading-7">
            {t('nav.more')}
          </Text>
        </GlassSurface>
        <AboutSection onOpenLicenses={props.onOpenLicenses} />
        <View className="px-4 py-2">
          <DownloadsSetting />
        </View>
        <SettingsSection
          alertsEnabled={props.alertsEnabled}
          agentAlertLevel={props.agentAlertLevel}
          backgroundMonitoringAvailable={props.backgroundMonitoringAvailable}
          persistentAlertDurationSeconds={props.persistentAlertDurationSeconds}
          biometricForKeys={props.biometricForKeys}
          biometricOnResume={props.biometricOnResume}
          globalKeyCount={props.globalKeyCount}
          knownHostCount={props.knownHostCount}
          appearance={props.appearance}
          appFontSizePercent={props.appFontSizePercent}
          fullscreenApp={props.fullscreenApp}
          appBackgroundImageUri={props.appBackgroundImageUri}
          appBackgroundDimming={props.appBackgroundDimming}
          appGlassEnabled={props.appGlassEnabled}
          developerOptionsEnabled={props.developerOptionsEnabled}
          language={props.language}
          keepScreenOn={props.keepScreenOn}
          reopenTerminalOnLaunch={props.reopenTerminalOnLaunch}
          agentCommand={props.agentCommand}
          terminalHistory={props.terminalHistory}
          terminalPreferences={props.terminalPreferences}
          onAlertsChange={props.onAlertsChange}
          onAgentAlertLevelChange={props.onAgentAlertLevelChange}
          onStartBackgroundMonitoring={props.onStartBackgroundMonitoring}
          onPersistentAlertDurationChange={
            props.onPersistentAlertDurationChange
          }
          onTestAgentNotification={props.onTestAgentNotification}
          onBiometricForKeysChange={props.onBiometricForKeysChange}
          onBiometricOnResumeChange={props.onBiometricOnResumeChange}
          onManageGlobalKeychain={props.onManageGlobalKeychain}
          onManageKnownHosts={props.onManageKnownHosts}
          onAppearanceChange={props.onAppearanceChange}
          onAppFontSizePercentChange={props.onAppFontSizePercentChange}
          onFullscreenAppChange={props.onFullscreenAppChange}
          onAppBackgroundImageChange={props.onAppBackgroundImageChange}
          onAppBackgroundDimmingChange={props.onAppBackgroundDimmingChange}
          onAppGlassEnabledChange={props.onAppGlassEnabledChange}
          onDeveloperOptionsEnabledChange={
            props.onDeveloperOptionsEnabledChange
          }
          onLanguageChange={props.onLanguageChange}
          onKeepScreenOnChange={props.onKeepScreenOnChange}
          onReopenTerminalOnLaunchChange={props.onReopenTerminalOnLaunchChange}
          onAgentCommandChange={props.onAgentCommandChange}
          onDeleteTerminalHistory={props.onDeleteTerminalHistory}
          onTerminalPreferencesChange={props.onTerminalPreferencesChange}
        />
        {props.developerOptionsEnabled ? <AppLogsSection /> : null}
      </ScrollView>
    </SettingsDetailsProvider>
  );
});
