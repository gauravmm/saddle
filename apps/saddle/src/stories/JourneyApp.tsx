import { useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';

import { HostSessionRecoveryScreen } from '../components/HostSessionRecoveryScreen';
import { AgentConversation } from './ChatJourney';
import { MainJourneys } from './MainJourneys';
import SettingsJourney from './SettingsJourney';
import { Terminal } from './TerminalJourney';
import { XrPresentation } from './XrPresentationJourney';

// No host credentials or network. The first reconnect times out, the second
// restores the same sandbox shell the terminal journey starts in.
function RecoverSession() {
  const [attempts, setAttempts] = useState(0);
  if (attempts >= 2) return <Terminal />;

  return (
    <HostSessionRecoveryScreen
      host="Orchard"
      busy={false}
      error={attempts === 1 ? 'Connection timed out' : null}
      onReconnect={() => setAttempts(count => count + 1)}
      onBack={() => setAttempts(0)}
    />
  );
}

export default function JourneyApp({ flow }: { flow: string }) {
  switch (flow) {
    case 'settings':
      return <SettingsJourney />;
    case 'main':
    case 'search':
    case 'add':
    case 'notification':
      return <MainJourneys />;
    case 'hosts':
      return <RecoverSession />;
    case 'chat':
      // The app's input bar pads itself; the fixture composer does not.
      return (
        <SafeAreaView className="flex-1" edges={['bottom']}>
          <AgentConversation />
        </SafeAreaView>
      );
    case 'terminal':
      return <Terminal />;
    case 'xr':
      return <XrPresentation initialLayout="phone" simulateTilt />;
    default:
      throw new Error(`Unknown journey: ${flow}`);
  }
}
