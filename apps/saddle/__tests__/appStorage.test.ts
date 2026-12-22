jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getAllKeys: jest.fn(), multiGet: jest.fn(), multiRemove: jest.fn(), removeItem: jest.fn(), clear: jest.fn(), setItem: jest.fn(), multiSet: jest.fn() },
}));
jest.mock('react-native-saddle-ssh', () => ({
  appDataMigrationComplete: jest.fn(), importLegacyAppData: jest.fn(),
  readAppData: jest.fn(), writeAppData: jest.fn(), selectLegacyAppDataKeys: jest.fn(),
}));
import LegacyStorage from '@react-native-async-storage/async-storage';
import { appDataMigrationComplete, importLegacyAppData, readAppData, writeAppData, selectLegacyAppDataKeys } from 'react-native-saddle-ssh';
import { AppStorage, RETIRED_VOICE_TRANSCRIPT_KEYS } from '../src/services/appStorage';
const native = { appDataMigrationComplete: jest.mocked(appDataMigrationComplete), importLegacyAppData: jest.mocked(importLegacyAppData), readAppData: jest.mocked(readAppData), writeAppData: jest.mocked(writeAppData) };
const TRUST = 'herdr.known-hosts.v1';
const VOICE = ['whip.voice.live.transcripts', 'whip.voice.transcripts'];
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  jest.resetAllMocks();
  native.appDataMigrationComplete.mockResolvedValue(false);
  jest.mocked(selectLegacyAppDataKeys).mockImplementation(keys => keys.filter(key => key.startsWith('herdr.')));
  jest.mocked(LegacyStorage.getAllKeys).mockResolvedValue([TRUST, 'third-party-key']);
  jest.mocked(LegacyStorage.multiGet).mockResolvedValue([[TRUST, 'old trust']]);
  native.readAppData.mockImplementation(async keys => keys.map(key => ({ key, value: 'persisted' })));
  native.writeAppData.mockResolvedValue(undefined);
  native.importLegacyAppData.mockResolvedValue(undefined);
  jest.mocked(LegacyStorage.multiRemove).mockResolvedValue(undefined);
});

test('imports a complete legacy snapshot once before concurrent consumers and startup batch', async () => {
  const storage = new AppStorage();
  await Promise.all([storage.multiGet([TRUST, 'herdr.hosts.v2']), storage.setItem('herdr.live.hosts.v1', '{}')]);
  // One enumeration for the voice transcript scrub, one for the import.
  expect(LegacyStorage.getAllKeys).toHaveBeenCalledTimes(2);
  expect(LegacyStorage.multiGet).toHaveBeenCalledTimes(1);
  expect(LegacyStorage.multiGet).toHaveBeenCalledWith([TRUST]);
  expect(native.importLegacyAppData).toHaveBeenCalledWith([{ key: TRUST, value: 'old trust' }]);
  expect(native.readAppData).toHaveBeenCalledWith([TRUST, 'herdr.hosts.v2']);
  expect(native.importLegacyAppData.mock.invocationCallOrder[0]).toBeLessThan(native.readAppData.mock.invocationCallOrder[0]);
});

test('a receipt skips the legacy store, including after values were deleted', async () => {
  native.appDataMigrationComplete.mockResolvedValue(true);
  await new AppStorage().removeItem(TRUST);
  // Only the voice transcript scrub enumerates keys; no legacy value is read.
  expect(LegacyStorage.getAllKeys).toHaveBeenCalledTimes(1);
  expect(LegacyStorage.multiGet).not.toHaveBeenCalled();
  expect(native.importLegacyAppData).not.toHaveBeenCalled();
  expect(native.writeAppData).toHaveBeenCalledWith([{ key: TRUST, value: undefined }]);
});

test.each(['missing', 'null', 'read failure', 'commit failure'])('failed import (%s) blocks writes and retries without an empty fallback', async mode => {
  if (mode === 'missing') jest.mocked(LegacyStorage.multiGet).mockResolvedValueOnce([]);
  if (mode === 'null') jest.mocked(LegacyStorage.multiGet).mockResolvedValueOnce([[TRUST, null]]);
  // The scrub enumerates keys first, so the import sees the second failure.
  if (mode === 'read failure') jest.mocked(LegacyStorage.getAllKeys).mockRejectedValueOnce(new Error('legacy read failed')).mockRejectedValueOnce(new Error('legacy read failed'));
  if (mode === 'commit failure') native.importLegacyAppData.mockRejectedValueOnce(new Error('commit failed'));
  const storage = new AppStorage();
  await expect(storage.setItem(TRUST, 'new trust')).rejects.toThrow();
  expect(native.writeAppData).not.toHaveBeenCalled();
  await storage.setItem(TRUST, 'new trust');
  expect(native.writeAppData).toHaveBeenCalledTimes(1);
});

test('serializes writes, deletes and reads through committed completion, and recovers after failure', async () => {
  native.appDataMigrationComplete.mockResolvedValue(true);
  let finish!: () => void;
  native.writeAppData.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  const storage = new AppStorage();
  const first = storage.setItem(TRUST, 'first');
  const second = storage.removeItem(TRUST);
  const read = storage.getItem(TRUST);
  for (let n = 0; n < 10; n++) await Promise.resolve();
  expect(native.writeAppData).toHaveBeenCalledTimes(1);
  expect(native.readAppData).not.toHaveBeenCalled();
  finish();
  await Promise.all([first, second, read]);
  expect(native.writeAppData.mock.calls).toEqual([[[{ key: TRUST, value: 'first' }]], [[{ key: TRUST, value: undefined }]]]);
  native.writeAppData.mockRejectedValueOnce(new Error('disk full'));
  await expect(storage.setItem(TRUST, 'failed')).rejects.toThrow('disk full');
  await storage.setItem(TRUST, 'retry');
});

test('rejects incomplete native snapshots and never reads old values as fallback', async () => {
  native.appDataMigrationComplete.mockResolvedValue(true);
  native.readAppData.mockResolvedValueOnce([]);
  await expect(new AppStorage().getItem(TRUST)).rejects.toThrow('incomplete snapshot');
  expect(LegacyStorage.multiGet).not.toHaveBeenCalled();
});

test('coalesces adjacent reads, with writes acting as ordering barriers', async () => {
  native.appDataMigrationComplete.mockResolvedValue(true);
  const storage = new AppStorage();
  const first = storage.getItem('first');
  const second = storage.getItem('second');
  const write = storage.setItem('first', 'changed');
  const after = storage.getItem('first');
  await expect(Promise.all([first, second, write, after])).resolves.toEqual(['persisted', 'persisted', undefined, 'persisted']);
  expect(native.readAppData.mock.calls).toEqual([[['first', 'second']], [['first']]]);
});

test('a new installation records an empty import without a legacy multi-read', async () => {
  jest.mocked(LegacyStorage.getAllKeys).mockResolvedValue([]);
  await new AppStorage().getItem(TRUST);
  expect(LegacyStorage.multiGet).not.toHaveBeenCalled();
  expect(native.importLegacyAppData).toHaveBeenCalledWith([]);
});

test('failed initialization clears a coalesced read batch so the next read can retry', async () => {
  native.appDataMigrationComplete.mockRejectedValueOnce(new Error('database unavailable'));
  const storage = new AppStorage();
  const first = storage.getItem(TRUST);
  const second = storage.getItem('herdr.hosts.v2');
  const failures = await Promise.allSettled([first, second]);
  expect(failures.every(result => result.status === 'rejected')).toBe(true);
  expect(native.readAppData).not.toHaveBeenCalled();
  await expect(storage.getItem(TRUST)).resolves.toBe('persisted');
  expect(native.readAppData).toHaveBeenCalledWith([TRUST]);
});

describe('retired voice transcript scrub', () => {
  test('removes exactly the two voice transcript keys and touches nothing else', async () => {
    expect(RETIRED_VOICE_TRANSCRIPT_KEYS).toEqual(VOICE);
    jest.mocked(LegacyStorage.getAllKeys).mockResolvedValue([TRUST, VOICE[0], 'third-party-key', VOICE[1], 'whip.voice.expanded.v1']);
    await new AppStorage().getItem(TRUST);
    await settle();
    expect(LegacyStorage.multiRemove).toHaveBeenCalledTimes(1);
    expect(LegacyStorage.multiRemove).toHaveBeenCalledWith(VOICE);
    for (const write of [LegacyStorage.removeItem, LegacyStorage.clear, LegacyStorage.setItem, LegacyStorage.multiSet]) {
      expect(write).not.toHaveBeenCalled();
    }
    expect(native.importLegacyAppData).toHaveBeenCalledWith([{ key: TRUST, value: 'old trust' }]);
  });

  test('runs once per launch and does not write when the keys are already gone', async () => {
    const storage = new AppStorage();
    await storage.getItem(TRUST);
    await storage.setItem(TRUST, 'changed');
    await storage.getItem(TRUST);
    await settle();
    expect(LegacyStorage.getAllKeys).toHaveBeenCalledTimes(2);
    expect(LegacyStorage.multiRemove).not.toHaveBeenCalled();
  });

  test.each(['enumeration', 'removal'])('a %s failure never blocks initialization or the import, and the next launch retries', async mode => {
    jest.mocked(LegacyStorage.getAllKeys).mockResolvedValue([TRUST, ...VOICE]);
    if (mode === 'enumeration') jest.mocked(LegacyStorage.getAllKeys).mockRejectedValueOnce(new Error('enumeration failed'));
    else jest.mocked(LegacyStorage.multiRemove).mockRejectedValueOnce(new Error('removal failed'));
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(new AppStorage().getItem(TRUST)).resolves.toBe('persisted');
    await settle();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining('retired-voice-transcript-scrub'));
    consoleError.mockRestore();
    expect(native.importLegacyAppData).toHaveBeenCalledWith([{ key: TRUST, value: 'old trust' }]);
    jest.mocked(LegacyStorage.multiRemove).mockClear();
    native.appDataMigrationComplete.mockResolvedValue(true);
    await new AppStorage().getItem(TRUST);
    await settle();
    expect(LegacyStorage.multiRemove).toHaveBeenCalledWith(VOICE);
  });
});
