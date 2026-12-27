import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ComponentProps } from 'react';
import { MoreScreen } from '../src/components/MoreScreen';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native-css-interop', () => {
  const { createElement } = jest.requireActual<typeof import('react')>('react');
  return { createElement, createInteropElement: createElement };
});
jest.mock('react-native-keyboard-controller', () => ({ KeyboardAwareScrollView: 'ScrollView' }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: { host?: string; count?: number }) => values?.count !== undefined ? `${key}:${values.count}` : values?.host ? `${key}:${values.host}` : key }) }));
jest.mock('../src/components/SettingsScreen', () => ({
  SettingRow: 'SettingRow',
  SettingsDetailsProvider: ({ children }: { children: React.ReactNode }) => children,
  SettingsSection: (props: { alertsEnabled?: boolean; onAlertsChange?: (value: boolean) => void }) =>
    jest.requireActual<typeof import('react')>('react').createElement('Settings', props),
}));
jest.mock('../src/components/AboutScreen', () => ({ AboutSection: 'About' }));
jest.mock('../src/hooks/useSectionExpansion', () => ({ useSectionExpansion: () => {
  const [expanded, setExpanded] = jest.requireActual<typeof import('react')>('react').useState(false);
  return { expanded, toggleExpanded: () => setExpanded(value => !value) };
} }));
jest.mock('../src/lib/hostProfiles', () => ({ DEFAULT_SSH_PORT: '22', hostDisplayName: (host: { name: string }) => host.name }));
jest.mock('lucide-react-native/icons/server', () => 'Server');
jest.mock('lucide-react-native/icons/pencil', () => 'Pencil');
jest.mock('lucide-react-native/icons/chevron-down', () => 'ChevronDown');
jest.mock('lucide-react-native/icons/chevron-up', () => 'ChevronUp');
jest.mock('../src/components/DownloadsSetting', () => ({ DownloadsSetting: 'DownloadsSetting' }));
jest.mock('@react-native-clipboard/clipboard', () => ({}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: 'SafeAreaView' }));
jest.mock('../src/services/latencyDiagnostics', () => ({}));
jest.mock('../src/components/app-ui', () => ({ hapticPress: (fn: () => void) => fn }));
jest.mock('../src/components/GlassControls', () => ({ GlassIconBadge: 'GlassIconBadge' }));
jest.mock('../src/components/ui/button', () => ({ Button: 'Button' }));
jest.mock('../src/components/GlassSurface', () => ({ GlassSurface: 'GlassSurface', GlassBackdrop: 'GlassBackdrop' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('../src/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('lucide-react-native/icons/arrow-left', () => 'ArrowLeft');
jest.mock('lucide-react-native/icons/chevron-left', () => 'ChevronLeft');
jest.mock('lucide-react-native/icons/plus', () => 'Plus');
jest.mock('lucide-react-native/icons/check', () => 'Check');
jest.mock('lucide-react-native/icons/chevron-right', () => 'ChevronRight');
jest.mock('lucide-react-native/icons/copy', () => 'Copy');
jest.mock('lucide-react-native/icons/file-text', () => 'FileText');
jest.mock('lucide-react-native/icons/x', () => 'X');

test('switching away and back reuses settings while actions and changed preferences stay current', () => {
  const first = jest.fn();
  const latest = jest.fn();
  const onNewHost = jest.fn();
  const props = { savedHosts: [], terminalPreferences: {}, alertsEnabled: true, onAlertsChange: first, onNewHost } as unknown as ComponentProps<typeof MoreScreen>;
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

test.each([true, false])('About gates logs on capture and visual hints on development mode (__DEV__ = %s)', dev => {
  const original = __DEV__;
  const onChange = jest.fn();
  const onTerminalPreferencesChange = jest.fn();
  const props = {
    savedHosts: [],
    terminalPreferences: { visualHints: false, fontSize: 15 },
    onDeveloperOptionsEnabledChange: onChange,
    onTerminalPreferencesChange,
  } as unknown as ComponentProps<typeof MoreScreen>;
  let view!: ReactTestRenderer;
  const about = () => view.root.findByType('About' as never);
  const toggle = (value: boolean) => act(() => { about().findByProps({ title: 'appLogs.capture' }).props.onChange(value); });
  const logs = () => about().findAllByProps({ accessibilityLabel: 'appLogs.open' });
  const overlay = () => about().findAllByProps({ title: 'settings.terminalVisualHints' });
  try {
    Object.assign(globalThis, { __DEV__: dev });
    act(() => { view = create(<MoreScreen {...props} developerOptionsEnabled={false} />); });
    expect(logs()).toHaveLength(0);
    expect(overlay()).toHaveLength(0);
    toggle(true);
    expect(onChange).toHaveBeenCalledWith(true);
    act(() => { view.update(<MoreScreen {...props} developerOptionsEnabled />); });
    expect(logs()).toHaveLength(1);
    expect(overlay()).toHaveLength(dev ? 1 : 0);
    if (dev) {
      act(() => { overlay()[0].props.onChange(true); });
      expect(onTerminalPreferencesChange).toHaveBeenCalledWith({ ...props.terminalPreferences, visualHints: true });
    }
    toggle(false);
    expect(onChange).toHaveBeenLastCalledWith(false);
    act(() => { view.update(<MoreScreen {...props} developerOptionsEnabled={false} />); });
    expect(logs()).toHaveLength(0);
    expect(overlay()).toHaveLength(0);
  } finally {
    Object.assign(globalThis, { __DEV__: original });
    act(() => { view?.unmount(); });
  }
});

test('Hosts opens the editor for the selected saved profile even when two profiles share an address', () => {
  const onEditHost = jest.fn();
  const savedHosts = [
    { id: 'one', name: 'Deploy', username: 'deploy', host: 'box.test', port: '' },
    { id: 'two', name: 'Admin', username: 'admin', host: 'box.test', port: '2222' },
  ];
  const onManageKnownHosts = jest.fn();
  const knownHosts = [{ host: 'BOX.TEST', port: 2222 }, { host: 'box.test', port: 2222 }];
  const props = { savedHosts, knownHosts, onEditHost, onManageKnownHosts, terminalPreferences: {} } as unknown as ComponentProps<typeof MoreScreen>;
  let view!: ReactTestRenderer;
  try {
    act(() => { view = create(<MoreScreen {...props} />); });
    act(() => { view.root.findByProps({ accessibilityLabel: 'hosts.title' }).props.onPress(); });
    expect(view.root.findAllByProps({ children: 'deploy@box.test:22' })).toHaveLength(1);
    expect(view.root.findAllByProps({ children: 'admin@box.test:2222' })).toHaveLength(1);
    act(() => { view.root.findByProps({ accessibilityLabel: 'hosts.edit:Admin' }).props.onPress(); });
    expect(onEditHost).toHaveBeenCalledTimes(1);
    expect(onEditHost).toHaveBeenCalledWith(savedHosts[1]);
    expect(view.root.findByProps({ accessibilityLabel: 'hosts.edit:Admin' }).props.accessibilityValue.text).toContain('hosts.trustedKeys:2');
    expect(view.root.findByProps({ accessibilityLabel: 'hosts.edit:Deploy' }).props.accessibilityValue.text).toContain('hosts.trustedKeys:0');
    act(() => { view.root.findByProps({ accessibilityLabel: 'settings.knownHosts' }).props.onPress(); });
    expect(onManageKnownHosts).toHaveBeenCalledTimes(1);
  } finally { act(() => { view?.unmount(); }); }
});
