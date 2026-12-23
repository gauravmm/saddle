import { BrowserSurface } from '../browser/BrowserSurface';
import { browserRegistry } from '../browser/registry';
import { MainJourneys } from './MainJourneys';
import { Terminal } from './TerminalJourney';
import { XrPresentation } from './XrPresentationJourney';

export default function JourneyApp({ flow }: { flow: string }) {
  switch (flow) {
    case 'settings':
      return <MainJourneys initialSettings />;
    case 'main':
    case 'search':
    case 'add':
    case 'notification':
      return <MainJourneys />;
    case 'launcher':
      return <MainJourneys singleHost />;
    case 'terminal':
      return <Terminal />;
    case 'browser':
      return (
        <>
          <MainJourneys onOpenBrowser={() => browserRegistry.openLocal()} />
          <BrowserSurface runtimes={[]} />
        </>
      );
    case 'xr':
      return <XrPresentation initialLayout="phone" simulateTilt />;
    default:
      throw new Error(`Unknown journey: ${flow}`);
  }
}
