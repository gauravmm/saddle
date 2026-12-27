import { Platform } from 'react-native';
import { BrowserSurface } from '../browser/BrowserSurface';
import { browserRegistry } from '../browser/registry';
import { MainJourneys } from './MainJourneys';
import { XrPresentation } from './XrPresentationJourney';

export default function JourneyApp({ flow }: { flow: string }) {
  switch (flow) {
    case 'toolbar':
    case 'settings':
      return <MainJourneys initialSettings />;
    case 'empty':
      return <MainJourneys empty />;
    case 'pins':
      return <MainJourneys pins />;
    case 'search':
      return <MainJourneys initialClosed={['cherusci/docs']} />;
    case 'main':
    case 'add':
    case 'notification':
      return <MainJourneys />;
    case 'launcher':
      return <MainJourneys singleHost />;
    case 'terminal':
      return <MainJourneys initialTerminal />;
    case 'browser':
      return (
        <>
          <MainJourneys onOpenBrowser={() => browserRegistry.openLocal()} />
          <BrowserSurface runtimes={[]} />
        </>
      );
    case 'xr':
      if (Platform.OS !== 'android') throw new Error('Head tilt requires Android');
      return <XrPresentation initialLayout="phone" simulateTilt />;
    default:
      throw new Error(`Unknown journey: ${flow}`);
  }
}
