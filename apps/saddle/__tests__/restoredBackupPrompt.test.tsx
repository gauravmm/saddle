import type { TFunction } from 'i18next';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Alert, NativeModules, Platform } from 'react-native';

import { useRestoredBackupPrompt } from '../src/hooks/useRestoredBackupPrompt';
import { en } from '../src/locales/en';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native', () => ({
  Alert: { alert: jest.fn() },
  NativeModules: { HerdrCredentialVault: {} },
  Platform: { OS: 'android' },
}));
jest.mock('../src/services/backgroundOperations', () => ({ reportBackgroundFailure: jest.fn() }));

const alert = jest.mocked(Alert.alert);
const t = ((key: keyof typeof en) => en[key]) as unknown as TFunction;
let root: ReactTestRenderer | undefined;
let native: { isDeviceBackupPromptPending: jest.Mock; setDeviceBackupEnabled: jest.Mock };

function Harness({ idle }: { idle: boolean }) {
  useRestoredBackupPrompt(idle, t);
  return null;
}
async function render(idle: boolean) {
  await act(async () => {
    if (root) root.update(<Harness idle={idle} />);
    else root = create(<Harness idle={idle} />);
  });
}
async function press(text: string) {
  const button = alert.mock.calls[0][2]?.find(candidate => candidate.text === text);
  await act(async () => { button?.onPress?.(); });
}

beforeEach(() => {
  Platform.OS = 'android';
  alert.mockClear();
  native = {
    isDeviceBackupPromptPending: jest.fn(async () => true),
    setDeviceBackupEnabled: jest.fn(async (value: boolean) => value),
  };
  NativeModules.HerdrCredentialVault = native;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
});

test.each([['Turn on', true], ['Not now', false]])('asks once after a restore and saves the answer %s', async (label, enabled) => {
  await render(true);
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert.mock.calls[0][0]).toBe('Backup is off on this device. Turn it on?');
  expect(alert.mock.calls[0][2]?.map(button => button.text)).toEqual(['Not now', 'Turn on']);
  expect(native.setDeviceBackupEnabled).not.toHaveBeenCalled();

  await press(label);
  expect(native.setDeviceBackupEnabled.mock.calls).toEqual([[enabled]]);
  await render(false);
  await render(true);
  expect(alert).toHaveBeenCalledTimes(1);
});

test('asks nothing when no restore is waiting for an answer', async () => {
  native.isDeviceBackupPromptPending.mockResolvedValue(false);
  await render(true);
  expect(native.isDeviceBackupPromptPending).toHaveBeenCalledTimes(1);
  expect(alert).not.toHaveBeenCalled();
});

test('waits for a credential unlock, including one that starts during the native read', async () => {
  await render(false);
  expect(native.isDeviceBackupPromptPending).not.toHaveBeenCalled();

  let resolve!: (pending: boolean) => void;
  native.isDeviceBackupPromptPending.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await render(true);
  await render(false);
  await act(async () => { resolve(true); });
  expect(alert).not.toHaveBeenCalled();

  await render(true);
  expect(alert).toHaveBeenCalledTimes(1);
});

test('reports a failed change the way Settings does', async () => {
  native.setDeviceBackupEnabled.mockRejectedValue(new Error('disk full'));
  await render(true);
  await press('Turn on');
  expect(alert).toHaveBeenLastCalledWith(en['settings.deviceBackupError']);
});

test('does nothing on iOS', async () => {
  Platform.OS = 'ios';
  await render(true);
  expect(native.isDeviceBackupPromptPending).not.toHaveBeenCalled();
  expect(alert).not.toHaveBeenCalled();
});
