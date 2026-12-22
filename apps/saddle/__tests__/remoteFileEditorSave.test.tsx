import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import type { RuntimeRemoteFileEntry } from 'react-native-saddle-ssh';
import { Button } from '../src/components/ui/button';
import { RemoteFileManager } from '../src/components/RemoteFileManager';
import type { HerdrClient } from '../src/services/HerdrClient';
import { cacheRemoteFile } from '../src/services/remoteFileTransfer';
import { useRemoteFileViewPreferences } from '../src/hooks/useRemoteFileViewPreferences';

// Caller-level witness: the real CodeEditor bridge handler drives the real RemoteFileManager
// save path and the real saveCachedRemoteText. Only the WebView and SFTP effects are doubles.
jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native-css-interop', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return { createElement, createInteropElement: createElement };
});
jest.mock('react-native-saddle-ssh', () => ({ formatGitDiffSelection: jest.fn() }));
jest.mock('@react-native-clipboard/clipboard', () => ({ setString: jest.fn() }));
jest.mock('expo-modules-core', () => ({ requireNativeViewManager: () => 'NativeEdgeBack' }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(), WebBrowserResultType: { OPENED: 'opened', DISMISS: 'dismiss' } }));
jest.mock('expo-file-system', () => ({ Directory: class { uri = ''; }, File: class { uri = ''; }, Paths: {} }));
jest.mock('lucide-react-native/icons/arrow-down', () => 'Icon');
jest.mock('lucide-react-native/icons/arrow-up', () => 'Icon');
jest.mock('lucide-react-native/icons/check', () => 'Icon');
jest.mock('lucide-react-native/icons/chevron-down', () => 'Icon');
jest.mock('lucide-react-native/icons/chevron-left', () => 'Icon');
jest.mock('lucide-react-native/icons/chevron-right', () => 'Icon');
jest.mock('lucide-react-native/icons/download', () => 'Icon');
jest.mock('lucide-react-native/icons/external-link', () => 'Icon');
jest.mock('lucide-react-native/icons/file-code-corner', () => 'Icon');
jest.mock('lucide-react-native/icons/file-exclamation-point', () => 'Icon');
jest.mock('lucide-react-native/icons/file-music', () => 'Icon');
jest.mock('lucide-react-native/icons/file-play', () => 'Icon');
jest.mock('lucide-react-native/icons/file-text', () => 'Icon');
jest.mock('lucide-react-native/icons/folder', () => 'Icon');
jest.mock('lucide-react-native/icons/folder-open', () => 'Icon');
jest.mock('lucide-react-native/icons/git-compare-arrows', () => 'Icon');
jest.mock('lucide-react-native/icons/image', () => 'Icon');
jest.mock('lucide-react-native/icons/pencil', () => 'Icon');
jest.mock('lucide-react-native/icons/refresh-cw', () => 'Icon');
jest.mock('lucide-react-native/icons/sliders-horizontal', () => 'Icon');
jest.mock('lucide-react-native/icons/trash', () => 'Icon');
jest.mock('lucide-react-native/icons/upload', () => 'Icon');
jest.mock('lucide-react-native/icons/x', () => 'Icon');
jest.mock('../src/components/MarkdownPreview', () => ({ MarkdownPreview: 'MarkdownPreview' }));
jest.mock('../src/components/MermaidPreview', () => ({ MermaidPreview: 'MermaidPreview' }));
jest.mock('../src/components/RemoteGitDiffPreview', () => ({ RemoteGitDiffPreview: 'RemoteGitDiffPreview' }));
jest.mock('../src/components/RemoteGitRepositorySummary', () => ({ RemoteGitRepositorySummary: 'RemoteGitRepositorySummary' }));
jest.mock('../src/components/RemoteAudioPreview', () => ({ RemoteAudioPreview: 'RemoteAudioPreview' }));
jest.mock('../src/components/RemoteTextPreview', () => ({ RemoteTextPreview: 'RemoteTextPreview' }));
jest.mock('../src/components/PagedRemoteTextPreview', () => ({ PagedRemoteTextPreview: 'PagedRemoteTextPreview' }));
jest.mock('../src/components/RemoteVideoPreview', () => ({ RemoteVideoPreview: 'RemoteVideoPreview' }));
jest.mock('../src/components/SvgPreview', () => ({ SvgPreview: 'SvgPreview' }));
jest.mock('../src/components/ZoomableImagePreview', () => ({ ZoomableImagePreview: 'ZoomableImagePreview' }));
jest.mock('../src/components/RemoteFileContextSheet', () => ({ RemoteFileContextSheet: 'RemoteFileContextSheet' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  cancelAnimation: jest.fn(),
  useAnimatedStyle: (callback: () => unknown) => callback(),
  useSharedValue: (value: number) => jest.requireActual('react').useRef({ value }).current,
  withSpring: (value: number) => value,
}));
jest.mock('react-native', () => {
  const native = jest.requireActual<typeof import('react-native')>('react-native');
  return Object.setPrototypeOf({
    ActivityIndicator: 'ActivityIndicator', Alert: { alert: jest.fn() },
    AppState: { currentState: 'active', addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
    FlatList: native.FlatList, Modal: 'Modal', Pressable: 'Pressable', View: 'View',
    KeyboardAvoidingView: 'KeyboardAvoidingView', Keyboard: { dismiss: jest.fn() },
    PanResponder: { create: jest.fn(() => ({ panHandlers: {} })) },
    Platform: { ...native.Platform, OS: 'android', select: (options: { android: unknown }) => options.android },
  }, native);
});
jest.mock('react-i18next', () => ({ useTranslation: () => ({
  i18n: { resolvedLanguage: 'en-US' },
  t: (key: string, values?: { name?: string }) => (values?.name ? `${key}:${values.name}` : key),
}) }));
jest.mock('../src/theme', () => ({ useTheme: () => ({ isDark: true, colors: { canvas: '#101218', text: '#fff', surface: '#222' } }), colorWithAlpha: () => '#000' }));
jest.mock('../src/components/GlassSurface', () => ({
  GlassOverlayHost: ({ children, overlays }: { children: ReactNode; overlays?: ReactNode }) =>
    jest.requireActual<typeof import('react')>('react').createElement('GlassOverlayHost', null, children, overlays),
  GlassSurface: 'GlassSurface',
  useAppGlassEnabled: () => false,
}));
jest.mock('../src/components/app-ui', () => ({ hapticPress: (callback: () => unknown) => callback }));
jest.mock('../src/components/ui/button', () => ({ Button: 'Button' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('../src/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('../src/components/ui/switch', () => ({ Switch: 'Switch' }));
jest.mock('../src/components/ui/input', () => ({ Input: 'Input' }));
jest.mock('../src/components/ConfirmationPopup', () => ({ ConfirmationPopup: 'ConfirmationPopup' }));
jest.mock('../src/hooks/useRemoteScrollProgress', () => ({ useRemoteScrollProgress: () => ({ onContentSizeChange: jest.fn(), onScroll: jest.fn(), onLayout: jest.fn() }) }));
jest.mock('../src/services/terminalAssets', () => ({ IOS_TERMINAL_ASSETS: null }));
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return { __esModule: true, default: React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({ injectJavaScript: jest.fn() }));
    return React.createElement('WebView', props);
  }) };
});
jest.mock('../src/services/appStorage', () => ({ appStorage: { getItem: jest.fn().mockResolvedValue(null), setItem: jest.fn().mockResolvedValue(undefined) } }));
jest.mock('../src/services/remoteFileTransfer', () => ({
  ...jest.requireActual<typeof import('../src/services/remoteFileTransfer')>('../src/services/remoteFileTransfer'),
  cacheRemoteFile: jest.fn(),
}));
jest.mock('../src/services/remoteGitPreferences', () => ({
  loadRemoteGitMode: jest.fn().mockResolvedValue(false), loadRemoteGitCollapsedPaths: jest.fn().mockResolvedValue([]),
  saveRemoteGitMode: jest.fn(), saveRemoteGitCollapsedPaths: jest.fn(),
}));
jest.mock('../src/hooks/useRemoteFileViewPreferences', () => ({ useRemoteFileViewPreferences: jest.fn() }));

interface CachedText {
  file: { text: jest.Mock; write: jest.Mock };
  uri: string;
  nativePath: string;
  dispose: jest.Mock;
}

const entries: RuntimeRemoteFileEntry[] = [
  { name: 'a.ts', path: '/repo/a.ts', kind: 'file', size: 10 },
  { name: 'b.ts', path: '/repo/b.ts', kind: 'file', size: 10 },
];
let tree: ReactTestRenderer;
let cachedFiles: Record<string, CachedText>;
let startUpload: jest.Mock;
let uploadResult: Promise<void>;
let client: HerdrClient;

const button = (label: string) => tree.root.findAllByType(Button).find(node => node.props.accessibilityLabel === label)!;
const editorWebView = () => tree.root.find(node => String(node.type) === 'WebView');
type BridgeHandler = (event: { nativeEvent: { data: string } }) => void;
async function post(handler: BridgeHandler, data: unknown) {
  await act(async () => { handler({ nativeEvent: { data: JSON.stringify(data) } }); });
}
async function editFile(name: string): Promise<BridgeHandler> {
  await act(async () => { button(`files.openFile:${name}`).props.onPress(); });
  await act(async () => { button('files.edit').props.onPress(); });
  const handler = editorWebView().props.onMessage as BridgeHandler;
  await post(handler, { type: 'ready' });
  return handler;
}
const localWrites = () => Object.values(cachedFiles).flatMap(cached => cached.file.write.mock.calls);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useRemoteFileViewPreferences).mockReturnValue({
    showHiddenFiles: true, sortField: 'name', sortDirection: 'ascending',
    setShowHiddenFiles: jest.fn(), selectSortField: jest.fn(),
  });
  cachedFiles = {};
  jest.mocked(cacheRemoteFile).mockImplementation(async (_client, remotePath) => {
    const name = remotePath.split('/').pop()!;
    const cached: CachedText = {
      file: { text: jest.fn().mockResolvedValue(`original ${name}`), write: jest.fn() },
      uri: `file:///cache/${name}`, nativePath: `/cache/${name}`, dispose: jest.fn(),
    };
    cachedFiles[remotePath] = cached;
    return cached as unknown as Awaited<ReturnType<typeof cacheRemoteFile>>;
  });
  uploadResult = Promise.resolve();
  startUpload = jest.fn(() => ({ result: uploadResult }));
  const native = {
    runtimeId: 'host', runtimeIncarnation: 1,
    status: jest.fn(() => ({ state: 'connected', generation: 1n })),
    listDirectory: jest.fn(async (path: string) => ({ path, entries })),
    cachedDirectory: jest.fn().mockReturnValue(null),
    statRemotePath: jest.fn(),
    stopPreview: jest.fn().mockResolvedValue(undefined),
    discoverGitRepository: jest.fn().mockResolvedValue(null),
    startUpload,
  };
  client = { native, activeNative: native } as unknown as HerdrClient;
});
afterEach(() => { act(() => tree?.unmount()); });

async function mount() {
  await act(async () => {
    tree = create(<RemoteFileManager visible client={client} hostId="host" initialPath="/repo" onPathChange={jest.fn()} onClose={jest.fn()} />);
  });
}

test('rejected, stale and in-flight save messages cannot write a remote file; an authorised save writes once', async () => {
  let finishUpload!: () => void;
  await mount();
  const save = await editFile('a.ts');

  // Rejected shapes and stale document generations never reach the SFTP upload.
  await post(save, { type: 'save', requestId: 1, value: 42 });
  await post(save, { type: 'save', requestId: 0, value: 'stale generation' });
  await post(save, { type: 'save', value: 'no generation' });
  act(() => { editorWebView().props.onLoadStart(); });
  await post(save, { type: 'save', requestId: 1, value: 'from the unloaded document' });
  expect(localWrites()).toHaveLength(0);
  expect(startUpload).not.toHaveBeenCalled();

  // Positive control: an authorised save for the current document writes exactly once.
  await post(save, { type: 'ready' });
  uploadResult = new Promise<void>(done => { finishUpload = done; });
  await post(save, { type: 'save', requestId: 3, value: 'saved text' });
  expect(cachedFiles['/repo/a.ts'].file.write.mock.calls).toEqual([['saved text']]);
  expect(startUpload.mock.calls).toEqual([['/cache/a.ts', '/repo']]);

  // While that upload is in flight the editor is read-only, so a second save is refused.
  await post(save, { type: 'save', requestId: 3, value: 'second save while busy' });
  expect(localWrites()).toHaveLength(1);
  expect(startUpload).toHaveBeenCalledTimes(1);
  await act(async () => { finishUpload(); });
});

// KNOWN BUG (reported, not fixed here): CodeSurface's bridge handler has no unmount guard and
// RemoteFileManager.savePreview writes to previewRef.current, not to the document the editor
// was opened for, so a late save from a.ts's editor uploads a.ts's text over b.ts.
// Remove `.failing` once saves are bound to their document.
test.failing('a save from a previous file\'s editor cannot write into the file now open', async () => {
  await mount();
  const staleSave = await editFile('a.ts');
  await act(async () => { button('files.cancelEdit').props.onPress(); });
  await act(async () => { button('files.backToDirectory').props.onPress(); });
  const currentSave = await editFile('b.ts');

  await post(staleSave, { type: 'save', requestId: 1, value: 'text typed into a.ts' });
  expect(localWrites()).toHaveLength(0);
  expect(startUpload).not.toHaveBeenCalled();

  // Positive control: the current editor's save writes b.ts.
  await post(currentSave, { type: 'save', requestId: 1, value: 'text typed into b.ts' });
  expect(cachedFiles['/repo/b.ts'].file.write.mock.calls).toEqual([['text typed into b.ts']]);
  expect(startUpload.mock.calls).toEqual([['/cache/b.ts', '/repo']]);
});
