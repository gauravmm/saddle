import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appStorage } from '../src/services/appStorage';
import { TerminalComposerStore } from '../src/lib/terminalComposerStore';
import { terminalRendererKey } from '../src/lib/terminalRenderer';
import { COMPOSER_SAVE_DEBOUNCE_MS, TERMINAL_INPUT_STORAGE_KEY, TerminalComposerPersistence } from '../src/services/terminalComposerPersistence';
import { recordStorageDiagnostic } from '../src/services/storageDiagnostics';

jest.mock('../src/services/appStorage', () => ({
  __esModule: true,
  appStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));
jest.mock('../src/services/storageDiagnostics', () => ({
  recordStorageDiagnostic: jest.fn(), storageErrorDetails: () => ({}), storageParseErrorDetails: () => ({}),
}));
jest.mock('../src/services/backgroundOperations', () => ({
  reportBackgroundFailure: (promise: Promise<unknown>) => { void promise.catch(jest.fn()); },
}));

// The real database refuses a write to any key its source does not list.
const nativeKeys = [...readFileSync(join(__dirname, '../../../rust/crates/saddle-ssh/src/app_database.rs'), 'utf8')
  .matchAll(/"((?:whip|herdr)\.[^"]+)"/g)].map(match => match[1]);
function requireNativeKey(id: string) {
  if (!nativeKeys.some(listed => listed === id || (/[.:]$/.test(listed) && id.startsWith(listed)))) {
    throw new Error(`InvalidEntry: ${id}`);
  }
}

const STORAGE_KEY = 'whip.terminal.composers.v1.host';
const OTHER_STORAGE_KEY = 'whip.terminal.composers.v1.other-host';
const key = terminalRendererKey('runtime', 'term');
const otherKey = terminalRendererKey('runtime', 'other');
const saved = { text: 'saved draft', composeOpen: true, composeExpanded: true };
const defaults = { text: '', composeOpen: false, composeExpanded: false };
let disk: Map<string, string>;
let instances: TerminalComposerPersistence[];
function setup() {
  const store = new TerminalComposerStore();
  const persistence = new TerminalComposerPersistence(store);
  instances.push(persistence);
  return { store, persistence };
}

beforeEach(() => {
  jest.useFakeTimers();
  instances = [];
  disk = new Map([[TERMINAL_INPUT_STORAGE_KEY, JSON.stringify({ mode: 'hidden', lastOpenMode: 'keys' })]]);
  jest.mocked(appStorage.getItem).mockReset().mockImplementation(async id => disk.get(id) ?? null);
  jest.mocked(appStorage.setItem).mockReset().mockImplementation(async (id, value) => { requireNativeKey(id); disk.set(id, value); });
  jest.mocked(appStorage.removeItem).mockReset().mockImplementation(async id => { requireNativeKey(id); disk.delete(id); });
  jest.mocked(recordStorageDiagnostic).mockClear();
});
afterEach(async () => {
  for (const persistence of instances) {
    await Promise.allSettled([persistence.flush()]);
    persistence.dispose();
  }
  jest.clearAllTimers();
  jest.useRealTimers();
});

test('debounces text edits and restores drafts and toggles across restarts with a new runtime ID', async () => {
  const { store, persistence } = setup();
  await persistence.bind('runtime', 'host');
  expect(store.snapshot(key)).toMatchObject(defaults);
  store.setText(key, 'first edit');
  await jest.advanceTimersByTimeAsync(COMPOSER_SAVE_DEBOUNCE_MS - 1);
  store.setText(key, saved.text);
  store.setToggles(key, true, true);
  await jest.advanceTimersByTimeAsync(COMPOSER_SAVE_DEBOUNCE_MS - 1);
  expect(appStorage.setItem).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(appStorage.setItem).toHaveBeenCalledTimes(1);
  expect(JSON.parse(disk.get(STORAGE_KEY)!)).toEqual({ term: saved });

  const restarted = setup();
  await restarted.persistence.bind('new-runtime', 'host');
  expect(restarted.store.snapshot(terminalRendererKey('new-runtime', 'term'))).toMatchObject(saved);
  expect(restarted.store.snapshot(terminalRendererKey('new-runtime', 'new-pane'))).toMatchObject(defaults);
});

test('identical terminal IDs remain independent across stable host identities', async () => {
  disk.set(STORAGE_KEY, JSON.stringify({ term: saved }));
  disk.set(OTHER_STORAGE_KEY, JSON.stringify({ term: { ...defaults, text: 'other host' } }));
  const { store, persistence } = setup();
  await Promise.all([persistence.bind('runtime', 'host'), persistence.bind('another-runtime', 'other-host')]);
  expect(store.snapshot(key)).toMatchObject(saved);
  expect(store.snapshot(terminalRendererKey('another-runtime', 'term'))).toMatchObject({ ...defaults, text: 'other host' });
  store.setText(key, 'updated');
  await persistence.flush();
  expect(JSON.parse(disk.get(OTHER_STORAGE_KEY)!)).toEqual({ term: { ...defaults, text: 'other host' } });
});

test('persists only text and toggles while attachments, queues, and pending images remain transient', async () => {
  const { store, persistence } = setup();
  await persistence.bind('runtime', 'host');
  store.setText(key, saved.text);
  store.setToggles(key, true, true);
  store.addAttachment(key, { id: 1, remotePath: '/private/image', previewUri: 'file:///image', dispose: jest.fn() });
  store.enqueue(key, 'queued text', []);
  store.beginImagePaste(key, jest.fn());
  await persistence.flush();
  expect(JSON.parse(disk.get(STORAGE_KEY)!)).toEqual({ term: saved });
  const restarted = setup();
  await restarted.persistence.bind('runtime', 'host');
  expect(restarted.store.snapshot(key)).toMatchObject({ ...saved, attachments: [], queue: [], imagePastes: new Map() });
});

test('late hydration preserves newer text edits, including edits cleared back to empty', async () => {
  let finish!: (value: string) => void;
  jest.mocked(appStorage.getItem).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { store, persistence } = setup();
  const loading = persistence.bind('runtime', 'host');
  store.setText(key, 'new edit');
  store.setText(key, '');
  finish(JSON.stringify({ term: saved }));
  await loading;
  expect(store.snapshot(key)).toMatchObject({ ...saved, text: '' });
  await persistence.flush();
  expect(JSON.parse(disk.get(STORAGE_KEY)!)).toEqual({ term: { ...saved, text: '' } });
});

test('late hydration merges saved text with newer toggles', async () => {
  let finish!: (value: string) => void;
  jest.mocked(appStorage.getItem).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { store, persistence } = setup();
  const loading = persistence.bind('runtime', 'host');
  store.setToggles(key, true);
  finish(JSON.stringify({ term: saved }));
  await loading;
  expect(store.snapshot(key)).toMatchObject({ ...saved, composeExpanded: false });
});

test('serializes writes and skips obsolete queued values so the newest edit wins', async () => {
  const { store, persistence } = setup();
  await persistence.bind('runtime', 'host');
  let finish!: () => void;
  jest.mocked(appStorage.setItem).mockImplementationOnce((id, value) => new Promise(resolve => {
    finish = () => { disk.set(id, value); resolve(); };
  }));
  store.setText(key, 'first');
  await jest.advanceTimersByTimeAsync(COMPOSER_SAVE_DEBOUNCE_MS);
  store.setText(key, 'second');
  await jest.advanceTimersByTimeAsync(COMPOSER_SAVE_DEBOUNCE_MS);
  store.setText(key, 'newest');
  expect(appStorage.setItem).toHaveBeenCalledTimes(1);
  finish();
  await persistence.flush();
  expect(appStorage.setItem).toHaveBeenCalledTimes(2);
  expect(JSON.parse(disk.get(STORAGE_KEY)!)).toEqual({ term: { ...defaults, text: 'newest' } });
});

test('permanent removal wins over an in-flight write and preserves sibling panes', async () => {
  const { store, persistence } = setup();
  await persistence.bind('runtime', 'host');
  store.setText(otherKey, 'sibling');
  store.setToggles(key, true, true);
  let finish!: () => void;
  jest.mocked(appStorage.setItem).mockImplementationOnce((id, value) => new Promise(resolve => {
    finish = () => { disk.set(id, value); resolve(); };
  }));
  await jest.advanceTimersByTimeAsync(COMPOSER_SAVE_DEBOUNCE_MS);
  persistence.retain('runtime', new Set(['other']));
  finish();
  await persistence.flush();
  expect(store.snapshot(key)).toMatchObject(defaults);
  expect(JSON.parse(disk.get(STORAGE_KEY)!)).toEqual({ other: { ...defaults, text: 'sibling' } });
  persistence.retain('runtime', new Set());
  await persistence.flush();
  expect(disk.has(STORAGE_KEY)).toBe(false);
});

test('removal before hydration cannot resurrect a deleted pane from disk', async () => {
  let finish!: (value: string) => void;
  jest.mocked(appStorage.getItem).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { store, persistence } = setup();
  const loading = persistence.bind('runtime', 'host');
  persistence.retain('runtime', new Set());
  finish(JSON.stringify({ term: saved }));
  await loading;
  await persistence.flush();
  expect(store.snapshot(key)).toMatchObject(defaults);
  expect(disk.has(STORAGE_KEY)).toBe(false);
});

test('temporary target loss and host detachment keep saved state for reconnecting', async () => {
  const { store, persistence } = setup();
  await persistence.bind('runtime', 'host');
  store.setText(key, saved.text);
  store.setToggles(key, true, true);
  store.retain(new Set());
  persistence.detach('runtime');
  store.removeSession('runtime');
  await persistence.flush();
  expect(JSON.parse(disk.get(STORAGE_KEY)!)).toEqual({ term: saved });
  await persistence.bind('replacement-runtime', 'host');
  expect(store.snapshot(terminalRendererKey('replacement-runtime', 'term'))).toMatchObject(saved);
});

test.each(['invalid json', '[]', '{"term":{"text":false}}'])('malformed records default safely: %s', async value => {
  disk.set(STORAGE_KEY, value);
  const { store, persistence } = setup();
  await persistence.bind('runtime', 'host');
  expect(store.snapshot(key)).toMatchObject(defaults);
});

test('failed reads do not overwrite saved data with defaults', async () => {
  disk.set(STORAGE_KEY, JSON.stringify({ term: saved }));
  jest.mocked(appStorage.getItem).mockRejectedValueOnce(new Error('unavailable'));
  const { store, persistence } = setup();
  await expect(persistence.bind('runtime', 'host')).rejects.toThrow('unavailable');
  store.setText(key, 'local edit');
  await jest.advanceTimersByTimeAsync(COMPOSER_SAVE_DEBOUNCE_MS);
  expect(JSON.parse(disk.get(STORAGE_KEY)!)).toEqual({ term: saved });
  expect(recordStorageDiagnostic).toHaveBeenCalledWith('error', 'storage-read-failed', expect.any(Object));
});

test('a later edit can persist after a failed write', async () => {
  const { store, persistence } = setup();
  await persistence.bind('runtime', 'host');
  jest.mocked(appStorage.setItem).mockRejectedValueOnce(new Error('unavailable'));
  store.setText(key, 'first');
  await expect(persistence.flush()).rejects.toThrow('unavailable');
  store.setText(key, 'retry');
  await persistence.flush();
  expect(JSON.parse(disk.get(STORAGE_KEY)!)).toEqual({ term: { ...defaults, text: 'retry' } });
});

test('an expanded terminal composer is restored although Chat has none open', async () => {
  const { store, persistence } = setup();
  await persistence.bind('runtime', 'host');
  store.setToggles(key, false, true);
  await persistence.flush();
  const restarted = setup();
  await restarted.persistence.bind('runtime', 'host');
  expect(restarted.store.snapshot(key)).toMatchObject({ composeOpen: false, composeExpanded: true });
});

describe('input mode', () => {
  const savedMode = () => JSON.parse(disk.get(TERMINAL_INPUT_STORAGE_KEY) ?? 'null');
  const compose = { mode: 'compose', lastOpenMode: 'compose' };

  test('is written at once and restored across restarts', async () => {
    const { store, persistence } = setup();
    await persistence.bind('runtime', 'host');
    store.inputMode.dispatch('compose');
    store.inputMode.dispatch('hidden');
    await persistence.flush();
    expect(savedMode()).toEqual({ mode: 'hidden', lastOpenMode: 'compose' });
    const restarted = setup();
    await restarted.persistence.bind('new-runtime', 'other-host');
    expect(restarted.store.inputMode.snapshot()).toEqual({ mode: 'hidden', lastOpenMode: 'compose' });
  });

  test('a late read cannot override what the user did meanwhile', async () => {
    disk.set(TERMINAL_INPUT_STORAGE_KEY, JSON.stringify(compose));
    let finish!: () => void;
    jest.mocked(appStorage.getItem).mockImplementation(async id => {
      const value = disk.get(id) ?? null;
      if (id === TERMINAL_INPUT_STORAGE_KEY) await new Promise<void>(resolve => { finish = resolve; });
      return value;
    });
    const { store, persistence } = setup();
    const loading = persistence.bind('runtime', 'host');
    store.inputMode.dispatch('keys');
    finish();
    await loading;
    expect(store.inputMode.snapshot()).toEqual({ mode: 'keys', lastOpenMode: 'keys' });
    await persistence.flush();
    expect(savedMode()).toEqual({ mode: 'keys', lastOpenMode: 'keys' });
  });

  test.each([
    ['an open composer', { term: { ...defaults, text: 'draft', composeOpen: true } }, compose],
    ['only closed composers', { term: { ...defaults, text: 'draft' } }, { mode: 'hidden', lastOpenMode: 'keys' }],
  ])('migrates once from %s', async (_name, records, expected) => {
    disk.delete(TERMINAL_INPUT_STORAGE_KEY);
    disk.set(STORAGE_KEY, JSON.stringify(records));
    disk.set(OTHER_STORAGE_KEY, JSON.stringify({ term: saved }));
    const { store, persistence } = setup();
    await persistence.bind('runtime', 'host');
    expect(store.inputMode.snapshot()).toEqual(expected);
    expect(store.snapshot(key).text).toBe('draft');
    await persistence.flush();
    expect(savedMode()).toEqual(expected);
    // From now on an open composer in a host record is Chat's alone.
    const restarted = setup();
    await restarted.persistence.bind('runtime', 'other-host');
    expect(restarted.store.inputMode.snapshot()).toEqual(expected);
  });

  test.each(['one after the other', 'at the same time'])('only the first host decides the migration when two bind %s', async order => {
    disk.delete(TERMINAL_INPUT_STORAGE_KEY);
    disk.set(STORAGE_KEY, JSON.stringify({ term: { ...defaults, text: 'draft' } }));
    disk.set(OTHER_STORAGE_KEY, JSON.stringify({ term: saved }));
    const { store, persistence } = setup();
    const first = persistence.bind('runtime', 'host');
    if (order === 'one after the other') await first;
    await Promise.all([first, persistence.bind('other-runtime', 'other-host')]);
    await persistence.flush();
    expect(store.inputMode.snapshot()).toEqual({ mode: 'hidden', lastOpenMode: 'keys' });
    expect(savedMode()).toEqual({ mode: 'hidden', lastOpenMode: 'keys' });
    expect(jest.mocked(appStorage.setItem).mock.calls.filter(([id]) => id === TERMINAL_INPUT_STORAGE_KEY)).toHaveLength(1);
  });

  test('migration cannot override what the user did meanwhile', async () => {
    disk.delete(TERMINAL_INPUT_STORAGE_KEY);
    disk.set(STORAGE_KEY, JSON.stringify({ term: saved }));
    const { store, persistence } = setup();
    const loading = persistence.bind('runtime', 'host');
    store.inputMode.dispatch('keys');
    await loading;
    await persistence.flush();
    expect(savedMode()).toEqual({ mode: 'keys', lastOpenMode: 'keys' });
  });

  test.each(['invalid json', '{"mode":"keys","lastOpenMode":"compose"}'])('a malformed record keeps the default and is not migrated over: %s', async value => {
    disk.set(TERMINAL_INPUT_STORAGE_KEY, value);
    disk.set(STORAGE_KEY, JSON.stringify({ term: saved }));
    const { store, persistence } = setup();
    await persistence.bind('runtime', 'host');
    expect(store.inputMode.snapshot()).toEqual({ mode: 'hidden', lastOpenMode: 'keys' });
    expect(store.snapshot(key)).toMatchObject(saved);
    expect(disk.get(TERMINAL_INPUT_STORAGE_KEY)).toBe(value);
    expect(recordStorageDiagnostic).toHaveBeenCalledWith('error', 'storage-read-failed', expect.objectContaining({ storageKey: TERMINAL_INPUT_STORAGE_KEY }));
  });
});
