import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Alert, Platform } from 'react-native';
import type { SettingsSectionProps } from '../src/components/SettingsScreen';
import { defaultDevicePreferences } from '../src/services/devicePreferences';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
let mockDisplayConnected = false;
jest.mock('../src/hooks/usePresentationSize', () => ({
  usePresentationSize: () => mockDisplayConnected ? { width: 800, height: 600 } : null,
}));
jest.mock('../src/i18n', () => ({ deviceLanguage: () => 'en' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true, default: { View: 'AnimatedView' },
  useSharedValue: (value: number) => ({ value }), useAnimatedStyle: () => ({}),
  Easing: { inOut: jest.fn() }, cancelAnimation: jest.fn(), withTiming: jest.fn(),
}));
jest.mock('react-native', () => ({
  Alert: { alert: jest.fn() },
  Switch: 'NativeSwitch',
  View: 'View', Image: 'Image', Pressable: 'Pressable', Modal: 'Modal', ScrollView: 'ScrollView',
  NativeModules: { WhipDevice: { motionState: async () => null } }, Platform: { OS: 'android', select: () => undefined }, StyleSheet: { create: (styles: object) => styles },
  useColorScheme: () => 'light',
}));
jest.mock('@react-native-community/slider', () => 'Slider');
jest.mock('../src/services/appStorage', () => ({ appStorage: { getItem: async () => null } }));
jest.mock('../src/services/appBackground', () => ({}));
jest.mock('../src/services/terminalBackground', () => ({}));
jest.mock('../src/services/notificationSettings', () => ({ openNotificationSettings: jest.fn() }));
import { openNotificationSettings } from '../src/services/notificationSettings';
jest.mock('../src/components/app-ui', () => ({ hapticPress: (fn: unknown) => fn, IconButton: 'IconButton' }));
jest.mock('../src/components/GlassSurface', () => ({ GlassSurface: 'GlassSurface', useAppGlassEnabled: () => false }));
jest.mock('../src/components/GlassControls', () => ({ GlassButton: 'GlassButton', GlassIconBadge: 'GlassIconBadge' }));
jest.mock('../src/components/CollapsibleSectionCard', () => ({ CollapsibleSectionCard: 'Section' }));
jest.mock('../src/components/ConfirmationPopup', () => ({ ConfirmationPopup: 'ConfirmationPopup' }));
jest.mock('../src/components/DeviceBackupDetails', () => ({ DeviceBackupDetails: 'DeviceBackupDetails' }));
jest.mock('../src/components/SettingsChoiceRow', () => ({ SettingsChoiceRow: 'SettingsChoiceRow' }));
jest.mock('../src/components/ui/button', () => ({ Button: 'Button' }));
jest.mock('@rn-primitives/switch', () => ({ Root: 'SwitchRoot', Thumb: 'SwitchThumb' }));
jest.mock('../src/components/ui/input', () => ({ Input: 'Input' }));
jest.mock('../src/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));

for (const icon of [
  'bell-ring', 'bot', 'case-sensitive', 'check', 'chevron-down', 'chevron-right', 'chevron-up',
  'code-xml', 'fingerprint-pattern', 'rotate-ccw-clock', 'image', 'image-plus', 'key-round', 'minus',
  'monitor', 'moon', 'palette', 'play', 'plus', 'server', 'shield-check', 'square-terminal',
  'sun', 'trash', 'volume-1', 'volume-2', 'x', 'info',
]) jest.doMock(`lucide-react-native/icons/${icon}`, () => icon);
const { SettingsSection } = jest.requireActual<typeof import('../src/components/SettingsScreen')>('../src/components/SettingsScreen');

function settingsProps(): SettingsSectionProps {
  return {
    ...defaultDevicePreferences,
    terminalPreferences: defaultDevicePreferences.terminal,
    terminalHistory: [],
    globalKeyCount: 0,
    knownHostCount: 0,
    backgroundMonitoringActive: false,
    backgroundMonitoringAvailable: false,
    onBackgroundMonitoringChange: jest.fn(async () => {}),
    onAlertsChange: jest.fn(),
    onAgentAlertLevelChange: jest.fn(),
    onPersistentAlertDurationChange: jest.fn(),
    onTestAgentNotification: jest.fn(),
    onBiometricForKeysChange: jest.fn(),
    onManageGlobalKeychain: jest.fn(),
    onManageKnownHosts: jest.fn(),
    onAppearanceChange: jest.fn(),
    onAppFontSizePercentChange: jest.fn(),
    onFullscreenAppChange: jest.fn(),
    onAppBackgroundImageChange: jest.fn(),
    onAppBackgroundDimmingChange: jest.fn(),
    onAppGlassEnabledChange: jest.fn(),
    onLanguageChange: jest.fn(),
    onKeepScreenOnChange: jest.fn(),
    onReopenTerminalOnLaunchChange: jest.fn(),
    onAgentCommandChange: jest.fn(),
    onDeleteTerminalHistory: jest.fn(),
    onToolbarChange: jest.fn(),
    onTerminalPreferencesChange: jest.fn(),
  };
}

test('phone settings lead with summaries and a connected display promotes the XR controls', async () => {
  const props = settingsProps();
  let renderer!: ReactTestRenderer;
  const screen = <SettingsSection {...props} alertsEnabled={false} />;
  await act(async () => { renderer = create(screen); });
  try {
    const sections = () => renderer.root.findAllByType('Section' as never).map(node => node.props);
    expect(sections().map(section => section.title).slice(0, 2)).toEqual(['settings.notifications', 'settings.terminal']);
    expect(sections().map(section => section.title)).not.toContain('settings.developer');
    expect(sections().map(section => section.title)).toContain('settings.agents');
    expect(sections().every(section => section.description && !section.expanded)).toBe(true);
    expect(sections()[0].description).toBe('settings.off');
    expect(sections()[1].description).toContain(`${props.terminalPreferences.fontSize}px`);
    mockDisplayConnected = true;
    await act(async () => { renderer.update(<SettingsSection {...props} />); });
    expect(sections()[0]).toMatchObject({ title: 'Saddle XR', expanded: true });
    expect(sections()[0].description).toContain('Display connected');
  } finally {
    mockDisplayConnected = false;
    act(() => renderer.unmount());
  }
});

test('settings give the title and switch one target and keep help separate even when disabled', async () => {
  const props = settingsProps();
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<SettingsSection {...props} alertsEnabled={false} appBackgroundImageUri={null} />); });
  try {
    const toggle = (label: string) => renderer.root.find(node =>
      String(node.type) === 'SwitchRoot' && node.props.accessibilityLabel === label);
    const alerts = toggle('settings.agentNotifications');
    expect(alerts.findByProps({ children: 'settings.agentNotifications' })).toBeTruthy();
    expect(alerts.findAllByProps({ accessibilityRole: 'button' })).toHaveLength(0);
    expect(alerts.findByType('SwitchThumb' as never).props.className).toContain('bg-muted-foreground');
    const help = renderer.root.findByProps({ accessibilityHint: 'settings.agentNotificationsCopy' });
    act(() => { help.props.onPress({ stopPropagation: jest.fn() }); });
    expect(props.onAlertsChange).not.toHaveBeenCalled();
    act(() => { alerts.props.onCheckedChange(true); });
    expect(props.onAlertsChange).toHaveBeenCalledWith(true);
    expect(toggle('settings.glass').props.disabled).toBe(true);
    expect(renderer.root.findByProps({ accessibilityHint: 'settings.glassRequiresImage' }).props.disabled).toBeFalsy();
  } finally {
    act(() => renderer.unmount());
  }
});

test('Android offers an explicit start only when eligible and always lets users stop, while iOS omits both', async () => {
  const os = Platform.OS;
  const props = settingsProps();
  let renderer!: ReactTestRenderer;
  const buttons = (title = 'settings.startForegroundService') => renderer.root.findAll(node =>
    String(node.type) === 'Button' && node.findAllByProps({ children: title }).length > 0);
  try {
    Platform.OS = 'android';
    await act(async () => { renderer = create(<SettingsSection {...props} backgroundMonitoringAvailable={false} />); });
    expect(buttons()).toHaveLength(0);
    await act(async () => renderer.update(<SettingsSection {...props} backgroundMonitoringAvailable backgroundMonitoringActive={null} />));
    expect(buttons()).toHaveLength(0);
    await act(async () => renderer.update(<SettingsSection {...props} backgroundMonitoringAvailable />));
    expect(props.onBackgroundMonitoringChange).not.toHaveBeenCalled();
    await act(async () => buttons()[0].props.onPress());
    expect(props.onBackgroundMonitoringChange).toHaveBeenLastCalledWith(true);
    await act(async () => renderer.update(<SettingsSection {...props} backgroundMonitoringActive />));
    expect(buttons()).toHaveLength(0);
    expect(renderer.root.findByProps({ children: 'settings.monitoringRunning' })).toBeTruthy();
    await act(async () => buttons('settings.stopForegroundService')[0].props.onPress());
    expect(props.onBackgroundMonitoringChange).toHaveBeenLastCalledWith(false);
    expect(renderer.root.findAllByType('NativeSwitch' as never)).toHaveLength(0);
    Platform.OS = 'ios';
    await act(async () => renderer.update(<SettingsSection {...props} backgroundMonitoringAvailable />));
    expect(buttons()).toHaveLength(0);
    // The row owns the tap and accessibility action, including over the switch.
    const switches = renderer.root.findAllByType('NativeSwitch' as never);
    expect(switches.length).toBeGreaterThan(0);
    for (const control of switches) {
      expect(control.props).toMatchObject({ accessible: false, pointerEvents: 'none' });
    }
  } finally {
    act(() => renderer?.unmount());
    Platform.OS = os;
  }
});


test('blocked notifications offer system settings and restored access shows the test result', async () => {
  const props = settingsProps();
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(<SettingsSection {...props} notificationsAllowed={false} />); });
  try {
    const button = (title: string) => renderer.root.find(node => String(node.type) === 'Button' &&
      node.findAllByProps({ children: title }).length > 0);
    expect(renderer.root.findByProps({ title: 'settings.notifications' }).props.description).toBe('alerts.blocked');
    expect(button('settings.testAgentNotification').props.disabled).toBe(true);
    await act(async () => button('alerts.blocked').props.onPress());
    expect(openNotificationSettings).toHaveBeenCalled();
    await act(async () => renderer.update(<SettingsSection {...props} notificationsAllowed />));
    for (const delivered of [false, true]) {
      jest.mocked(props.onTestAgentNotification).mockResolvedValueOnce(delivered);
      await act(async () => button('settings.testAgentNotification').props.onPress());
      expect(Alert.alert).toHaveBeenLastCalledWith(delivered ? 'alerts.testDelivered' : 'alerts.testUnconfirmed');
    }
  } finally {
    act(() => renderer.unmount());
  }
});
