import { NativeModules, Platform } from 'react-native';

const directory: string | undefined = Platform.OS === 'ios'
  ? (NativeModules.WhipLaunchScreen as { terminalAssetDirectory?: string } | undefined)?.terminalAssetDirectory
  : undefined;

export const IOS_TERMINAL_ASSETS = directory ? {
  directoryURL: directory,
  indexURL: `${directory.replace(/\/$/, '')}/herdr-terminal.html`,
  mermaidURL: `${directory.replace(/\/$/, '')}/mermaid-preview.html`,
} : null;
