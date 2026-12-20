import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ComponentProps } from 'react';
import { MoreScreen } from '../src/components/MoreScreen';

jest.mock('react-native-css-interop/jsx-runtime', () => jest.requireActual('react/jsx-runtime'));
jest.mock('react-native-css-interop', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return { createElement, createInteropElement: createElement };
});
jest.mock('react-native-keyboard-controller', () => ({ KeyboardAwareScrollView: 'ScrollView' }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../src/components/SettingsScreen', () => ({
  SettingsDetailsProvider: ({ children }: { children: React.ReactNode }) => children,
  SettingsSection: (props: { openAiSectionRef: React.Ref<unknown>; onOpenAiLayout: () => void; alertsEnabled?: boolean; onAlertsChange?: (value: boolean) => void }) =>
    jest.requireActual<typeof import('react')>('react').createElement('OpenAiAnchor', { ...props, ref: props.openAiSectionRef, onLayout: props.onOpenAiLayout }),
}));
jest.mock('../src/components/AboutScreen', () => ({ AboutSection: () => null }));
jest.mock('../src/components/DownloadsSetting', () => ({ DownloadsSetting: 'DownloadsSetting' }));
jest.mock('../src/components/AppLogsScreen', () => ({ AppLogsSection: () => null }));
jest.mock('../src/components/GlassSurface', () => ({ GlassSurface: 'GlassSurface' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));

test('switching away and back reuses settings while actions and changed preferences stay current', () => {
  const first = jest.fn();
  const latest = jest.fn();
  const props = { membershipEnabled: false, alertsEnabled: true, onAlertsChange: first,
    entitlements: { hasCapability: () => false } } as unknown as ComponentProps<typeof MoreScreen>;
  let view!: ReactTestRenderer;
  try {
    act(() => { view = create(<MoreScreen {...props} />); });
    const settings = view.root.findByType('OpenAiAnchor' as never).props;
    act(() => { view.update(<MoreScreen {...props} onAlertsChange={latest} />); });
    expect(view.root.findByType('OpenAiAnchor' as never).props).toBe(settings);
    act(() => { settings.onAlertsChange(false); });
    expect(latest).toHaveBeenCalledWith(false);
    expect(first).not.toHaveBeenCalled();
    act(() => { view.update(<MoreScreen {...props} alertsEnabled={false} />); });
    expect(view.root.findByType('OpenAiAnchor' as never).props.alertsEnabled).toBe(false);
  } finally { act(() => { view.unmount(); }); }
});
