import './global.css';
import './src/i18n';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import { useEffect, useState } from 'react';
import { Linking, NativeModules, Platform, Settings } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { PortalHost } from '@rn-primitives/portal';
import { QueryClientProvider } from '@tanstack/react-query';
import { ReducedMotionProvider } from './src/components/app-ui';
import { appQueryClient } from './src/services/appQueryClient';
import { guiFontAssets } from './src/services/guiFontAssets';
import JourneyApp from './src/stories/JourneyApp';

function Recorder() {
  const [loaded, error] = useFonts(guiFontAssets);
  const [flow, setFlow] = useState(null);
  useEffect(() => {
    if (Platform.OS === 'ios') {
      // XCUITest supplies -SaddleJourney <flow> through the launch argument domain.
      setFlow(Settings.get('SaddleJourney') || 'main');
      return;
    }
    Linking.getInitialURL().then(url => setFlow(url?.split('/').pop() || 'main'));
  }, []);
  useEffect(() => {
    if (flow && (loaded || error)) NativeModules.WhipLaunchScreen.hide();
  }, [flow, loaded, error]);
  if (!flow || !(loaded || error)) return null;
  return (
    <SafeAreaProvider>
      <KeyboardProvider statusBarTranslucent navigationBarTranslucent preserveEdgeToEdge preload={false}>
        <QueryClientProvider client={appQueryClient}>
          <ReducedMotionProvider>
            {/* As in AppShell: screens own the space behind the navigation bar. */}
            <SafeAreaView className="flex-1 bg-background" edges={['top', 'left', 'right']}>
              <JourneyApp flow={flow} />
            </SafeAreaView>
            <PortalHost />
          </ReducedMotionProvider>
        </QueryClientProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

registerRootComponent(Recorder);
