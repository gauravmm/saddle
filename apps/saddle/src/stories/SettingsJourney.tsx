import { useEffect, useState, type ComponentProps } from 'react';
import { AboutSection } from '../components/AboutScreen';
import { AppLogsSection } from '../components/AppLogsScreen';
import { DownloadsSetting } from '../components/DownloadsSetting';
import type { RemoteDownload } from '../services/remoteDownloads';
import { HostsSetting } from '../components/HostsSetting';
import { SettingsHeader } from '../components/MoreScreen';
import { ScrollView, View } from 'react-native';

import {
  SettingsDetailsProvider,
  SettingsSection,
  type SettingsSectionProps,
} from '../components/SettingsScreen';
import { PersistSectionExpansion } from '../hooks/useSectionExpansion';
import { defaultDevicePreferences } from '../services/devicePreferences';

const ignore = () => undefined;
const ignoreAsync = () => Promise.resolve();

const settings: Omit<SettingsSectionProps, 'onToolbarChange'> = {
  ...defaultDevicePreferences,
  terminalPreferences: defaultDevicePreferences.terminal,
  terminalHistory: [],
  globalKeyCount: 0,
  knownHostCount: 0,
  backgroundMonitoringActive: true,
  backgroundMonitoringAvailable: true,
  onAlertsChange: ignore,
  onAgentAlertLevelChange: ignore,
  onBackgroundMonitoringChange: ignoreAsync,
  onPersistentAlertDurationChange: ignore,
  onTestAgentNotification: () => Promise.resolve(true),
  onBiometricForKeysChange: ignore,
  onManageGlobalKeychain: ignore,
  onManageKnownHosts: ignore,
  onAppearanceChange: ignore,
  onAppFontSizePercentChange: ignore,
  onFullscreenAppChange: ignore,
  onAppBackgroundImageChange: ignore,
  onAppBackgroundDimmingChange: ignore,
  onAppGlassEnabledChange: ignore,
  onLanguageChange: ignore,
  onKeepScreenOnChange: ignore,
  onReopenTerminalOnLaunchChange: ignore,
  onAgentCommandChange: ignore,
  onDeleteTerminalHistory: ignore,
  onTerminalPreferencesChange: ignore,
};

function JourneyDownloads() {
  const [days, setDays] = useState(7);
  const [items, setItems] = useState<RemoteDownload[]>([{
    id: 'guide',
    name: 'guide.pdf',
    hostId: 'Cherusci',
    remotePath: '/docs/guide.pdf',
    phase: 'completed',
    bytesTransferred: 524288,
    totalBytes: 524288,
    createdAt: 0,
    operation: { executionId: 'guide' },
  }]);
  return (
    <DownloadsSetting store={{
      snapshot: () => items,
      subscribe: () => ignore,
      retentionDays: () => days,
      refreshHistory: ignoreAsync,
      setRetentionDays: value => Promise.resolve(setDays(value)),
      removeFromHistory: id => Promise.resolve(setItems(rows => rows.filter(row => row.id !== id))),
      clearHistory: () => Promise.resolve(setItems([])),
      open: ignoreAsync,
      cancel: ignoreAsync,
      retry: ignoreAsync,
    }} />
  );
}

export default function SettingsJourney(props: ComponentProps<typeof SettingsHeader> &
  Pick<ComponentProps<typeof HostsSetting>, 'savedHosts' | 'onEditHost'>) {
  // Two rows appear when their native state arrives, in either order, and the
  // order decides how later heights round to pixels. One new width once both
  // are in lays the page out again from the same state in every recording.
  const [toolbar, setToolbar] = useState<SettingsSectionProps['terminalPreferences']['toolbar']>();
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), 1000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <PersistSectionExpansion.Provider value={false}>
      <SettingsDetailsProvider>
        <ScrollView
          className="flex-1 bg-background"
          removeClippedSubviews={false}
          showsVerticalScrollIndicator={false}
        >
          <SettingsHeader {...props} />
          <View style={{ marginRight: settled ? 0 : 8 }}>
            <View className="px-4 pt-2">
              <HostsSetting savedHosts={props.savedHosts} onEditHost={props.onEditHost}
                knownHosts={[]} onManageKnownHosts={ignore} />
            </View>
            <SettingsSection {...settings} terminalPreferences={{ ...settings.terminalPreferences, toolbar }}
              onToolbarChange={setToolbar} />
            <AboutSection onOpenLicenses={ignore}>
              <AppLogsSection enabled={false} onChange={ignore} />
            </AboutSection>
            <View className="px-4 py-2">
              <JourneyDownloads />
            </View>
          </View>
        </ScrollView>
      </SettingsDetailsProvider>
    </PersistSectionExpansion.Provider>
  );
}
