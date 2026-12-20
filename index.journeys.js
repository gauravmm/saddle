import './global.css';
import './src/i18n';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import { useEffect, useState } from 'react';
import { Linking, NativeModules } from 'react-native';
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
    Linking.getInitialURL().then(url => setFlow(url?.split('/').pop() || 'hosts'));
  }, []);
  useEffect(() => {
    if (flow && (loaded || error)) NativeModules.WhipLaunchScreen.hide();
  }, [flow, loaded, error]);
  if (!flow || !(loaded || error)) return null;
  return (
    <SafeAreaProvider>
      <KeyboardProvider preload={false}>
        <QueryClientProvider client={appQueryClient}>
          <ReducedMotionProvider>
            <SafeAreaView className="flex-1 bg-background">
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
