import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { terminalPalettes } from '../src/lib/terminalPalette';
import { OpenBrowserButton } from '../src/browser/OpenBrowserButton';
import { browserRegistry } from '../src/browser/registry';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native', () => ({
  View: 'View',
  useColorScheme: () => 'light',
  Platform: { OS: 'android' },
  NativeModules: {},
}));
jest.mock('../src/components/ui/button', () => ({ Button: 'Button' }));
jest.mock('../src/components/app-ui', () => ({
  hapticPress: (handler: () => void) => handler,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: () => 'Open browser' }),
}));
jest.mock('lucide-react-native/icons/earth', () => ('Globe2'));

test('Open Browser appears only for its own pane and closes with its session', async () => {
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(<OpenBrowserButton runtimeId="host" paneId="pane" />);
  });
  expect(view.toJSON()).toBeNull();
  const identity = {
    runtimeId: 'host',
    sessionId: 'agent',
    paneId: 'pane',
    terminalId: 'terminal',
  };
  const transport = { startWebPreview: jest.fn(), stopPreview: jest.fn() };
  await act(async () => {
    browserRegistry.ensure(
      { ...identity, sessionId: 'unrelated', paneId: 'other-pane' },
      transport,
    );
  });
  expect(view.toJSON()).toBeNull();
  await act(async () => {
    browserRegistry.ensure(identity, transport);
  });
  expect(browserRegistry.forPane(identity.runtimeId, identity.paneId)?.identity).toEqual(identity);
  expect(view.root.findByType('Globe2' as never).props.color).toBe(terminalPalettes.light.accent);
  const button = view.root.findByProps({ accessibilityLabel: 'Open browser' });
  await act(async () => {
    button.props.onPress();
  });
  expect(browserRegistry.visibleId).toBe('agent');
  await act(async () => {
    browserRegistry.hide();
  });
  expect(view.toJSON()).not.toBeNull();
  await act(async () => {
    await browserRegistry.close('agent');
  });
  expect(view.toJSON()).toBeNull();
  await act(async () => {
    view.unmount();
    await browserRegistry.closeHost('host');
  });
});
