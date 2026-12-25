import './src/logBoxWarnings';
import { registerRootComponent } from 'expo';
import { AppRegistry } from 'react-native';
import './src/i18n';
import App from './App';
import { remoteDownloads, initializeRemoteDownloads } from './src/services/remoteDownloads';

// Android starts a task for a transfer attempt. Returning immediately would
// suspend JS timers while Rust is still downloading. A retry gets its own task.
AppRegistry.registerHeadlessTask('WhipSftpDownload', () => async ({ id }) => {
  await remoteDownloads.initialize();
  const running = () => remoteDownloads.snapshot().some(job => job.busy && job.operation.executionId === id);
  if (!running()) return;
  await new Promise(resolve => {
    const unsubscribe = remoteDownloads.subscribe(() => {
      if (!running()) {
        unsubscribe();
        resolve();
      }
    });
  });
});
initializeRemoteDownloads();
registerRootComponent(App);
