import { KeyboardAwareScrollView as ScrollView } from 'react-native-keyboard-controller';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import Plus from 'lucide-react-native/icons/plus';
import { memo, useEffect, useState } from 'react';
import { observeBackgroundMonitoring } from '../services/backgroundMonitoring';
import { useCommittedCallbacks } from '../hooks/useCommittedCallbacks';
import { Platform, Pressable, View } from 'react-native';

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

type Props = Omit<SettingsSectionProps, 'backgroundMonitoringActive'> & {
  onOpenLicenses: () => void;
  onNewHost: () => void;
  onBack?: () => void;
};

export function MoreScreen(props: Props) {
  return <MoreScreenContent {...useCommittedCallbacks(props)} />;
}

export function SettingsHeader({ onBack, onNewHost }: Pick<Props, 'onBack' | 'onNewHost'>) {
  const { t } = useTranslation();
  return (
    <GlassSurface className="flex-row items-center gap-3 border-b border-border/60 px-4 py-3">
      {onBack ? (
        <Pressable
          accessibilityLabel={t('session.backToHerd')}
          accessibilityRole="button"
          className="size-12 items-center justify-center rounded-full"
          onPress={onBack}
        >
          <Icon as={Platform.OS === 'ios' ? ChevronLeft : ArrowLeft} size={Platform.OS === 'ios' ? 26 : 20} className="ios:text-primary" />
        </Pressable>
      ) : null}
      <Text accessibilityRole="header" className="flex-1 text-[22px] font-semibold leading-7">
        {t('settings.title')}
      </Text>
      <Pressable
        accessibilityLabel={t('hosts.add')}
        accessibilityRole="button"
        className="min-h-12 flex-row items-center gap-2 rounded-full bg-secondary px-4 ios:bg-transparent ios:px-0"
        onPress={onNewHost}
      >
        <Icon as={Plus} size={18} className="ios:text-primary" />
        <Text className="text-sm font-semibold ios:text-[17px] ios:font-normal ios:text-primary">{t('hosts.add')}</Text>
      </Pressable>
    </GlassSurface>
  );
}

const MoreScreenContent = memo(function MoreContent(props: Props) {
  const [active, setActive] = useState<boolean | null>(null);
  useEffect(() => observeBackgroundMonitoring(setActive), []);
  return (
    <SettingsDetailsProvider>
      <ScrollView className="flex-1">
        <SettingsHeader onBack={props.onBack} onNewHost={props.onNewHost} />
        <SettingsSection
          notificationsAllowed={props.notificationsAllowed}
          alertsEnabled={props.alertsEnabled}
          agentAlertLevel={props.agentAlertLevel}
          backgroundMonitoringActive={active}
          backgroundMonitoringAvailable={props.backgroundMonitoringAvailable}
          persistentAlertDurationSeconds={props.persistentAlertDurationSeconds}
          biometricForKeys={props.biometricForKeys}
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
          onBackgroundMonitoringChange={props.onBackgroundMonitoringChange}
          onPersistentAlertDurationChange={
            props.onPersistentAlertDurationChange
          }
          onTestAgentNotification={props.onTestAgentNotification}
          onBiometricForKeysChange={props.onBiometricForKeysChange}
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
        <AboutSection onOpenLicenses={props.onOpenLicenses} />
        <View className="px-4 py-2">
          <DownloadsSetting />
        </View>
        {props.developerOptionsEnabled ? <AppLogsSection /> : null}
      </ScrollView>
    </SettingsDetailsProvider>
  );
});
