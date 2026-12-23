import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import {
  observeBackgroundMonitoring,
  updateMonitoringCounts,
  dismissPersistentAgentAlert,
  stopBackgroundMonitoring,
  prepareSpokenAgentAlert,
  startBackgroundMonitoring,
} from '../src/services/backgroundMonitoring';

jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  DeviceEventEmitter: { addListener: jest.fn() },
  NativeModules: {
    HerdrBackground: {
      observeMonitoring: jest.fn(),
      start: jest.fn().mockResolvedValue(undefined),
      updateCounts: jest.fn(),
      stop: jest.fn(),
      dismissPersistentAlert: jest.fn().mockResolvedValue(undefined),
      prepareSpokenAlert: jest.fn().mockResolvedValue(undefined),
    },
  },
}));

beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = 'android';
});

test('zero connected hosts updates the notification without resuming a dismissed service', async () => {
  await updateMonitoringCounts(0, 3, 0);
  expect(NativeModules.HerdrBackground.updateCounts).toHaveBeenCalledWith(0, 3, 0);
  expect(NativeModules.HerdrBackground.start).not.toHaveBeenCalled();
  await startBackgroundMonitoring();
  await stopBackgroundMonitoring();
  expect(NativeModules.HerdrBackground.start).toHaveBeenCalledTimes(1);
  expect(NativeModules.HerdrBackground.stop).toHaveBeenCalledTimes(1);
});

test('pairs notification audio with the Rust alert effect that owns its speech', async () => {
  await prepareSpokenAgentAlert('notification', 'channel', true, [0, 200], 'effect');
  expect(NativeModules.HerdrBackground.prepareSpokenAlert).toHaveBeenCalledWith(
    'notification', 'channel', true, [0, 200], 'effect',
  );
});

test('targets persistent cleanup to the notification supplied by Rust', async () => {
  await dismissPersistentAgentAlert('old-notification');
  expect(
    NativeModules.HerdrBackground.dismissPersistentAlert,
  ).toHaveBeenCalledWith('old-notification');
});

test('global cleanup explicitly requests dismissal without a notification target', async () => {
  await dismissPersistentAgentAlert();
  expect(
    NativeModules.HerdrBackground.dismissPersistentAlert,
  ).toHaveBeenCalledWith(null);
});

test('iOS dismisses its native atomic playback unit', async () => {
  Platform.OS = 'ios';
  await dismissPersistentAgentAlert('notification');
  expect(
    NativeModules.HerdrBackground.dismissPersistentAlert,
  ).toHaveBeenCalledWith('notification');
});

test('iOS does not start or update the Android service', async () => {
  Platform.OS = 'ios';
  await updateMonitoringCounts(1, 1, 2);
  await startBackgroundMonitoring();
  expect(NativeModules.HerdrBackground.updateCounts).not.toHaveBeenCalled();
  expect(NativeModules.HerdrBackground.start).not.toHaveBeenCalled();
});

test('monitoring listens before requesting the current service state and unsubscribes on exit', () => {
  const remove = jest.fn();
  const onChange = jest.fn();
  const subscribe = DeviceEventEmitter.addListener as jest.Mock;
  subscribe.mockReturnValue({ remove });
  const unsubscribe = observeBackgroundMonitoring(onChange);
  expect(subscribe).toHaveBeenCalledWith('SaddleMonitoringActive', onChange);
  expect(subscribe.mock.invocationCallOrder[0]).toBeLessThan(
    NativeModules.HerdrBackground.observeMonitoring.mock.invocationCallOrder[0],
  );
  unsubscribe?.();
  expect(remove).toHaveBeenCalledTimes(1);
  Platform.OS = 'ios';
  expect(observeBackgroundMonitoring(onChange)).toBeUndefined();
  expect(subscribe).toHaveBeenCalledTimes(1);
});

test('iOS without the optional speech engine can still schedule and dismiss ordinary alerts', async () => {
  Platform.OS = 'ios';
  const original = NativeModules.HerdrBackground;
  try {
    NativeModules.HerdrBackground = {};
    await expect(prepareSpokenAgentAlert('notification', 'channel', true, [], 'effect')).resolves.toBeUndefined();
    await expect(dismissPersistentAgentAlert('notification')).resolves.toBeUndefined();
  } finally {
    NativeModules.HerdrBackground = original;
  }
});
