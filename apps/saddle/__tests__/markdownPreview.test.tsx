import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MarkdownPreview } from '../src/components/MarkdownPreview';
import type { HerdrClient } from '../src/services/HerdrClient';
import { cacheRemoteFile, type CachedRemoteFile } from '../src/services/remoteFileTransfer';
import { acquireRemoteImage } from '../src/services/remoteImageCache';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native-saddle-ssh', () => require('../__mocks__/preparedMarkdown'));
jest.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: { android: unknown }) => options.android },
  Alert: { alert: jest.fn() }, Linking: { openURL: jest.fn() },
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../src/hooks/useRemoteScrollProgress', () => ({ useRemoteScrollProgress: () => ({ onContentSizeChange: jest.fn(), onScroll: mockProgress }) }));
jest.mock('../src/services/terminalAssets', () => ({ IOS_TERMINAL_ASSETS: null }));
const colors = { canvas: '#000', text: '#fff', link: '#00f', divider: '#444', surface: '#222' };
jest.mock('../src/theme', () => ({ useTheme: () => ({ scheme: 'dark', colors }) }));
jest.mock('../src/services/backgroundOperations', () => ({ reportBackgroundFailure: jest.fn() }));
jest.mock('../src/services/remoteFileTransfer', () => ({ cacheRemoteFile: jest.fn() }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('react-native-webview', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return { __esModule: true, default: React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({ injectJavaScript: mockInject }));
    return React.createElement('WebView', props);
  }) };
});
const mockReadBase64 = jest.fn();
const mockInject = jest.fn();
const mockProgress = jest.fn();
const content = '<a href="docs/details.md"><img src="images/icon.svg" width="128"></a>';
const path = '/repo/README.md';
const svgPath = resolve(__dirname, '__fixtures__/architecture.svg');
const svg = readFileSync(svgPath, 'utf8');
const svgBase64 = readFileSync(svgPath, 'base64');
const svgData = `data:image/svg+xml;base64,${svgBase64}`;
let renderer: ReactTestRenderer;
let caches: CachedRemoteFile[];
const listDirectory = jest.fn();
const statRemotePath = jest.fn();
const onOpenRemotePath = jest.fn().mockResolvedValue(undefined);
const client = { native: { runtimeId: 'host', runtimeIncarnation: 1, listDirectory, statRemotePath } } as unknown as HerdrClient;
const props = { client, content, remotePath: path, onOpenRemotePath,
  progressIdentity: { hostId: 'host', remotePath: path, modificationDate: '', fileSize: content.length } };
const webView = () => renderer.root.find(node => String(node.type) === 'WebView');
async function message(data: object) {
  await act(async () => { webView().props.onMessage({ nativeEvent: { data: JSON.stringify(data) } }); });
}
async function mount() {
  await act(async () => { renderer = create(<MarkdownPreview {...props} />); });
  await message({ type: 'ready' });
  await message({ type: 'images', requestId: 1, targets: ['images/icon.svg', 'images/screen.png'] });
}
beforeEach(() => {
  jest.clearAllMocks(); caches = [];
  listDirectory.mockResolvedValue({ entries: [
    { name: 'icon.svg', kind: 'file', size: svg.length }, { name: 'screen.png', kind: 'file', size: 50 },
  ] });
  statRemotePath.mockImplementation(async (remotePath: string) => ({
    name: remotePath.split('/').pop(), path: remotePath, kind: 'file', size: 50, modifiedAt: 1,
  }));
  mockReadBase64.mockImplementation(async (remotePath: string) => remotePath.endsWith('.svg') ? svgBase64 : 'cG5n');
  jest.mocked(cacheRemoteFile).mockImplementation(async (_client, remotePath) => {
    const name = remotePath.split('/').pop();
    const cached = { file: { base64: () => mockReadBase64(remotePath) },
      uri: `file:///cache/${name}/${name}`, dispose: jest.fn() } as unknown as CachedRemoteFile;
    caches.push(cached); return cached;
  });
});
afterEach(() => { act(() => renderer?.unmount()); });

test('renders original HTML, caches SFTP images as data URLs, retains links, and disposes caches', async () => {
  await mount();
  expect(mockInject.mock.calls[0][0]).toContain(JSON.stringify(content));
  expect(listDirectory).toHaveBeenCalledTimes(1);
  expect(mockReadBase64).toHaveBeenCalledWith('/repo/images/icon.svg');
  expect(mockInject).toHaveBeenCalledWith(`window.herdrSetMarkdownImage(1, "images/icon.svg", "${svgData}"); true;`);
  expect(mockInject).toHaveBeenCalledWith('window.herdrSetMarkdownImage(1, "images/screen.png", "data:image/png;base64,cG5n"); true;');
  await message({ type: 'link', target: 'docs/details.md', requestId: 1 });
  expect(onOpenRemotePath).toHaveBeenCalledWith('/repo/docs/details.md');
  expect(webView().props.onShouldStartLoadWithRequest({ url: 'file:///private/file' })).toBe(false);
  act(() => renderer.unmount());
  for (const cached of caches) expect(cached.dispose).toHaveBeenCalledTimes(1);
});
test('keeps loading after an image read fails and ignores stale bridge messages', async () => {
  mockReadBase64.mockRejectedValueOnce(new Error('Image unavailable'));
  await mount();
  expect(mockInject).toHaveBeenCalledWith('window.herdrSetMarkdownImage(1, "images/screen.png", "data:image/png;base64,cG5n"); true;');
  await message({ type: 'images', requestId: 0, targets: ['another.png'] });
  await message({ type: 'link', requestId: 0, target: 'another.md' });
  expect(cacheRemoteFile).toHaveBeenCalledTimes(2);
  expect(onOpenRemotePath).not.toHaveBeenCalled();
  await message({ type: 'position', requestId: 1, x: 0, y: 123, width: 393, height: 4000 });
  expect(mockProgress).toHaveBeenCalledWith({ nativeEvent: { contentOffset: { x: 0, y: 123 }, contentSize: { width: 393, height: 4000 } } });
});
test('does not inject or start another download when closing during an SVG read', async () => {
  let finishRead!: (value: string) => void;
  const pending = new Promise<string>(done => { finishRead = done; });
  mockReadBase64.mockReturnValueOnce(pending);
  await mount();
  act(() => renderer.unmount());
  await act(async () => { finishRead(svgBase64); await pending; });
  expect(mockInject.mock.calls.filter(([script]: [string]) => script.startsWith('window.herdrSetMarkdownImage'))).toHaveLength(0);
  expect(cacheRemoteFile).toHaveBeenCalledTimes(1);
  expect(caches[0].dispose).toHaveBeenCalledTimes(1);
});

test('reuses a chat-owned raster image and releases only the Markdown preview lease', async () => {
  const chatImage = await acquireRemoteImage(client, '/repo/images/screen.png');
  const shared = caches[0];
  await mount();
  expect(jest.mocked(cacheRemoteFile).mock.calls.filter(([, imagePath]) => imagePath === '/repo/images/screen.png')).toHaveLength(1);
  expect(mockInject).toHaveBeenCalledWith('window.herdrSetMarkdownImage(1, "images/screen.png", "data:image/png;base64,cG5n"); true;');
  act(() => renderer.unmount());
  expect(shared.dispose).not.toHaveBeenCalled();
  chatImage.dispose();
  expect(shared.dispose).toHaveBeenCalledTimes(1);
});

test('does not start a raster download when closed during its metadata read', async () => {
  let finishStat!: (entry: { name: string; path: string; kind: string; size: number }) => void;
  statRemotePath.mockReturnValueOnce(new Promise(done => { finishStat = done; }));
  await mount();
  expect(statRemotePath).toHaveBeenCalledWith('/repo/images/screen.png');
  act(() => renderer.unmount());
  await act(async () => { finishStat({ name: 'screen.png', path: '/repo/images/screen.png', kind: 'file', size: 50 }); });
  expect(cacheRemoteFile).toHaveBeenCalledTimes(1);
  expect(jest.mocked(cacheRemoteFile).mock.calls[0][1]).toBe('/repo/images/icon.svg');
  expect(mockInject.mock.calls.filter(([script]: [string]) => script.includes('data:image/png'))).toHaveLength(0);
});

test('enforces the image byte budget using fresh sizes instead of the directory listing', async () => {
  const targets = ['first.png', 'second.png', 'third.png'];
  listDirectory.mockResolvedValue({ entries: targets.map(name => ({ name, kind: 'file', size: 50 })) });
  statRemotePath.mockImplementation(async (remotePath: string) => ({
    name: remotePath.split('/').pop(), path: remotePath, kind: 'file', size: 20 * 1024 * 1024,
  }));
  await act(async () => { renderer = create(<MarkdownPreview {...props} />); });
  await message({ type: 'ready' });
  await message({ type: 'images', requestId: 1, targets });
  expect(cacheRemoteFile).toHaveBeenCalledTimes(2);
  expect(mockReadBase64).not.toHaveBeenCalledWith('/repo/third.png');
  expect(mockInject).toHaveBeenCalledWith('window.herdrFinishMarkdownImages(1); true;');
});

test('ignores malformed, unknown and remote-image bridge messages, and opens an ordinary web link', async () => {
  const { Linking } = jest.requireMock<typeof import('react-native')>('react-native');
  jest.mocked(Linking.openURL).mockResolvedValue(undefined);
  await act(async () => { renderer = create(<MarkdownPreview {...props} />); });
  await message({ type: 'ready' });
  const injectedAfterRender = mockInject.mock.calls.length;
  await act(async () => { webView().props.onMessage({ nativeEvent: { data: 'not json' } }); });
  await message({ type: 'openFile', requestId: 1, target: '/etc/passwd' });
  await message({ type: 'images', requestId: 1, targets: ['https://tracker.example/pixel.png', '//cdn.example/x.png', 'file:///etc/passwd', 'data:image/png;base64,cG5n'] });
  expect(listDirectory).not.toHaveBeenCalled();
  expect(statRemotePath).not.toHaveBeenCalled();
  expect(cacheRemoteFile).not.toHaveBeenCalled();
  expect(onOpenRemotePath).not.toHaveBeenCalled();
  expect(Linking.openURL).not.toHaveBeenCalled();
  expect(mockInject.mock.calls.slice(injectedAfterRender).map(([script]: [string]) => script))
    .toEqual(['window.herdrFinishMarkdownImages(1); true;']);
  // Positive control: a current-request web link is honoured, through the OS and not SFTP.
  await message({ type: 'link', requestId: 1, target: 'https://example.com/docs' });
  expect(Linking.openURL).toHaveBeenCalledWith('https://example.com/docs');
  expect(onOpenRemotePath).not.toHaveBeenCalled();
});

// KNOWN GAP (reported, not fixed here): MarkdownPreview.tsx:149-151 hands every non-SFTP link
// target to Linking.openURL without a scheme allowlist, relying on the WebView's DOMPurify pass.
// Remove `.failing` once the native handler rejects non-web schemes itself.
test.failing('does not hand intent, file, content or javascript link targets to the OS', async () => {
  const { Linking } = jest.requireMock<typeof import('react-native')>('react-native');
  jest.mocked(Linking.openURL).mockResolvedValue(undefined);
  await act(async () => { renderer = create(<MarkdownPreview {...props} />); });
  await message({ type: 'ready' });
  for (const target of ['intent://scan/#Intent;scheme=zxing;end', 'file:///data/data/app/secret', 'content://com.example/secret', ['javascript', 'alert(1)'].join(':')]) {
    await message({ type: 'link', requestId: 1, target });
  }
  expect(Linking.openURL).not.toHaveBeenCalled();
  expect(onOpenRemotePath).not.toHaveBeenCalled();
});
