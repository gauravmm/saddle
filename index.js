import './src/logBoxWarnings';
import { registerRootComponent } from 'expo';
import { AppRegistry } from 'react-native';
import './src/i18n';
import App from './App';
import { remoteDownloads, initializeRemoteDownloads } from './src/services/remoteDownloads';

AppRegistry.registerHeadlessTask('WhipSftpDownload', () => ({ id }) => remoteDownloads.wait(id));
initializeRemoteDownloads();
registerRootComponent(App);
