import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ComponentProps } from 'react';
import { MoreScreen } from '../src/components/MoreScreen';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native-css-interop', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return { createElement, createInteropElement: createElement };
});
jest.mock('react-native-keyboard-controller', () => ({ KeyboardAwareScrollView: 'ScrollView' }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../src/components/SettingsScreen', () => ({
  SettingsDetailsProvider: ({ children }: { children: React.ReactNode }) => children,
  SettingsSection: (props: { alertsEnabled?: boolean; onAlertsChange?: (value: boolean) => void }) =>
    jest.requireActual<typeof import('react')>('react').createElement('Settings', props),
}));
jest.mock('../src/components/AboutScreen', () => ({ AboutSection: () => null }));
jest.mock('../src/components/DownloadsSetting', () => ({ DownloadsSetting: 'DownloadsSetting' }));
jest.mock('../src/components/AppLogsScreen', () => ({ AppLogsSection: () => null }));
jest.mock('../src/components/GlassSurface', () => ({ GlassSurface: 'GlassSurface' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('../src/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('lucide-react-native/icons/arrow-left', () => 'ArrowLeft');
jest.mock('lucide-react-native/icons/chevron-left', () => 'ChevronLeft');
jest.mock('lucide-react-native/icons/plus', () => 'Plus');

test('switching away and back reuses settings while actions and changed preferences stay current', () => {
  const first = jest.fn();
  const latest = jest.fn();
  const onNewHost = jest.fn();
  const props = { alertsEnabled: true, onAlertsChange: first, onNewHost } as unknown as ComponentProps<typeof MoreScreen>;
  let view!: ReactTestRenderer;
  try {
    act(() => { view = create(<MoreScreen {...props} />); });
    act(() => { view.root.findByProps({ accessibilityLabel: 'hosts.add' }).props.onPress(); });
    expect(onNewHost).toHaveBeenCalledTimes(1);
    const settings = view.root.findByType('Settings' as never).props;
    act(() => { view.update(<MoreScreen {...props} onAlertsChange={latest} />); });
    expect(view.root.findByType('Settings' as never).props).toBe(settings);
    act(() => { settings.onAlertsChange(false); });
    expect(latest).toHaveBeenCalledWith(false);
    expect(first).not.toHaveBeenCalled();
    act(() => { view.update(<MoreScreen {...props} alertsEnabled={false} />); });
    expect(view.root.findByType('Settings' as never).props.alertsEnabled).toBe(false);
  } finally { act(() => { view.unmount(); }); }
});
