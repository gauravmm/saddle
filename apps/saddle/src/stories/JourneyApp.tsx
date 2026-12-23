import { SafeAreaView } from 'react-native-safe-area-context';

import { AgentConversation } from './ChatJourney';
import { MainJourneys } from './MainJourneys';
import SettingsJourney from './SettingsJourney';
import { Terminal } from './TerminalJourney';
import { XrPresentation } from './XrPresentationJourney';

export default function JourneyApp({ flow }: { flow: string }) {
  switch (flow) {
    case 'settings':
      return <SettingsJourney />;
    case 'main':
    case 'search':
    case 'add':
    case 'notification':
      return <MainJourneys />;
    case 'launcher':
      return <MainJourneys singleHost />;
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
