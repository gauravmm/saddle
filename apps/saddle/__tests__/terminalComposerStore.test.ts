import { TerminalComposerStore, type ComposeAttachment } from '../src/lib/terminalComposerStore';
import { terminalRendererKey } from '../src/lib/terminalRenderer';
import type { TerminalRenderTarget } from '../src/lib/terminalRenderer';
import { TerminalSubmissionQueue, TerminalSubmissionStatus, TerminalSubmissionFailure } from '../test-support/mockTerminalSubmissions';

const first = terminalRendererKey('host-1', 'terminal-1');
const second = terminalRendererKey('host-2', 'terminal-1');
const attachment = (id: number): ComposeAttachment => ({
  id, remotePath: `/remote/file-${id}`, previewUri: null, dispose: jest.fn(),
});

test('only unsent edits follow a verified terminal handoff, including after source rail pruning', () => {
  const store = new TerminalComposerStore();
  const file = attachment(1);
  const queued = store.enqueue(first, 'uncertain submit', [file]);
  const draft = { text: 'unsent', composeExpanded: true };
  store.restore(first, draft);
  const project = (logicalId: string) => store.restoreHandoffs({
    sessions: [{
      id: 'host-2',
      terminalRail: { terminals: [{ terminalId: 'terminal-1', paneId: 'pane' }] },
      terminalRoutes: { pane: { attached: true, logicalId } },
    }],
  } as unknown as Parameters<typeof store.restoreHandoffs>[0]);
  const rollback = store.prepareHandoff(first, 'same lifetime');
  rollback();
  project('same lifetime');
  expect(store.snapshot(second).text).toBe('');
  expect(store.snapshot(first)).toMatchObject({ ...draft, queue: [queued] });
  expect(file.dispose).not.toHaveBeenCalled();
  store.prepareHandoff(first, 'same lifetime');
  store.retainTerminals(new Set(), 'host-1');
  project('reused address');
  expect(store.snapshot(second).text).toBe('');
  project('same lifetime');
  expect(store.snapshot(second)).toMatchObject({ ...draft, queue: [], attachments: [] });
  expect(file.dispose).toHaveBeenCalledTimes(1);
});

test('Herdr messages wait for the host connection and can send with a released viewport', async () => {
  const store = new TerminalComposerStore();
  let connected = false;
  const target = {
    key: first,
    client: { native: { runtimeId: 'host-1', runtimeIncarnation: 1, status: () => ({ state: connected ? 'connected' : 'disconnected' }) } },
    session: { terminalId: 'terminal-1', paneId: 'pane-1', kind: 'herdr', status: 'disconnected' },
  } as unknown as TerminalRenderTarget;
  const history = jest.fn();
  store.updateSubmissionTargets([target]);
  store.attachSubmissions(async (permit, _key, parts) => { await permit.dispatch(parts); }, history);
  store.enqueue(first, 'Voice prompt', []);
  store.startSubmissions();
  await Promise.resolve();
  expect(store.snapshot(first).queue).toHaveLength(1);
  expect(history).not.toHaveBeenCalled();

  connected = true;
  store.updateSubmissionTargets([target]);
  await Promise.resolve();
  await Promise.resolve();
  expect(store.snapshot(first).queue).toHaveLength(0);
  expect(history).toHaveBeenCalledWith('Voice prompt');
});

test('submitting transfers the complete draft to its queue in one notification', () => {
  const store = new TerminalComposerStore();
  const file = attachment(1);
  store.setText(first, 'hello');
  store.addAttachment(first, file);
  store.setText(second, 'other draft');
  const otherDraft = store.snapshot(second);
  const observed: ReturnType<typeof store.snapshot>[] = [];
  store.subscribe(() => observed.push(store.snapshot(first)));

  const queued = store.submitDraft(first)!;

  expect(observed).toHaveLength(1);
  expect(observed[0]).toMatchObject({ text: '', attachments: [], queue: [queued] });
  expect(queued).toMatchObject({ text: 'hello', attachments: [file], pasteEvents: ['hello', file.remotePath] });
  expect(store.snapshot(second)).toBe(otherDraft);
  expect(file.dispose).not.toHaveBeenCalled();
  expect(store.submitDraft(first)).toBeNull();
});

test('retry and unqueue preserve new edits and transfer attachment ownership exactly once', () => {
  const store = new TerminalComposerStore();
  store.attachSubmissions(async () => {}, jest.fn());
  const native = TerminalSubmissionQueue.instances.at(-1)!;
  const queuedFile = attachment(1);
  const draftFile = attachment(2);
  store.setText(first, 'queued');
  store.addAttachment(first, queuedFile);
  const message = store.submitDraft(first)!;
  native.project(first, message.id, { status: TerminalSubmissionStatus.Preparing });
  expect(store.unqueue(first, message.id)).toBeNull();
  native.project(first, message.id, { status: TerminalSubmissionStatus.Retrying, attempts: 1, failure: TerminalSubmissionFailure.Unavailable });
  store.setText(first, 'new edit');
  store.addAttachment(first, draftFile);
  const listener = jest.fn();
  store.subscribe(listener);

  expect(store.unqueue(first, message.id)).toEqual({ wasHead: true });
  expect(listener).toHaveBeenCalledTimes(1);
  expect(store.snapshot(first)).toMatchObject({ text: 'queued\nnew edit', attachments: [queuedFile, draftFile], queue: [] });
  native.project(first, message.id, 'accepted');
  expect(queuedFile.dispose).not.toHaveBeenCalled();
  store.removeAttachment(first, queuedFile.id);
  store.releaseResources();
  store.releaseResources();
  expect(queuedFile.dispose).toHaveBeenCalledTimes(1);
  expect(draftFile.dispose).toHaveBeenCalledTimes(1);
  expect(store.snapshot(first).text).toBe('queued\nnew edit');
});

test('a completed send leaves subsequent edits intact and disposes only its attachments', () => {
  const store = new TerminalComposerStore();
  const history = jest.fn();
  store.attachSubmissions(async () => {}, history);
  const native = TerminalSubmissionQueue.instances.at(-1)!;
  const sentFile = attachment(1);
  const draftFile = attachment(2);
  const message = store.enqueue(first, 'send', [sentFile])!;
  store.setText(first, 'next');
  store.addAttachment(first, draftFile);
  native.project(first, message.id, { status: TerminalSubmissionStatus.Retrying, attempts: 1, failure: TerminalSubmissionFailure.Unavailable });
  expect(store.snapshot(first).queue[0]).toMatchObject({ sending: false, attempts: 1, error: expect.stringContaining('not been sent') });
  native.project(first, message.id, { status: TerminalSubmissionStatus.Preparing, failure: undefined });
  expect(store.snapshot(first).queue[0]).toMatchObject({ sending: true, attempts: 1, error: null });

  native.project(first, message.id, 'accepted');
  native.project(first, message.id, 'accepted');
  expect(store.snapshot(first)).toMatchObject({ text: 'next', attachments: [draftFile], queue: [] });
  expect(sentFile.dispose).toHaveBeenCalledTimes(1);
  expect(draftFile.dispose).not.toHaveBeenCalled();
  expect(history).toHaveBeenCalledTimes(1);
  expect(history).toHaveBeenCalledWith('send /remote/file-1');
});

test('renderer resource release preserves native queued messages and their attachment ownership', () => {
  const store = new TerminalComposerStore();
  const file = attachment(1);
  const message = store.enqueue(first, 'offline', [file])!;
  store.releaseResources();
  expect(store.snapshot(first).queue).toEqual([message]);
  expect(file.dispose).not.toHaveBeenCalled();
  store.removeSession('host-1');
  expect(file.dispose).toHaveBeenCalledTimes(1);
});

test('pending images block only their own target and finish in the originating draft', () => {
  const store = new TerminalComposerStore();
  store.setText(first, 'first');
  store.setText(second, 'second');
  const image = attachment(1);
  const id = store.beginImagePaste(first, jest.fn());
  expect(store.submitDraft(first)).toBeNull();
  expect(store.submitDraft(second)).not.toBeNull();
  const listener = jest.fn();
  store.subscribe(listener);

  store.finishImagePaste(first, id, image);

  expect(listener).toHaveBeenCalledTimes(1);
  expect(store.snapshot(first).imagePastes.size).toBe(0);
  expect(store.snapshot(first).attachments).toEqual([{ ...image, id }]);
  expect(store.snapshot(second).attachments).toEqual([]);
  expect(store.submitDraft(first)).not.toBeNull();
});

test.each(['remove-target', 'unmount'] as const)('late images are discarded after %s, including when the target is reused', cleanup => {
  const store = new TerminalComposerStore();
  const cancel = jest.fn();
  const id = store.beginImagePaste(first, cancel);
  store.setText(first, 'saved text');
  if (cleanup === 'remove-target') store.retain(new Set());
  else store.releaseResources();
  const nextId = store.beginImagePaste(first, jest.fn());
  const lateImage = attachment(1);

  store.finishImagePaste(first, id, lateImage);

  expect(cancel).toHaveBeenCalledTimes(1);
  expect(lateImage.dispose).toHaveBeenCalledTimes(1);
  expect(store.snapshot(first).attachments).toEqual([]);
  expect([...store.snapshot(first).imagePastes.keys()]).toEqual([nextId]);
  expect(store.snapshot(first).text).toBe('saved text');
});

test('removing a host releases its resources without removing another host with the same terminal ID', () => {
  const store = new TerminalComposerStore();
  const file = attachment(1);
  store.enqueue(first, 'send', [file]);
  store.setText(second, 'other host');
  const otherDraft = store.snapshot(second);
  store.removeSession('host-1');
  store.removeSession('host-1');
  expect(file.dispose).toHaveBeenCalledTimes(1);
  expect(store.snapshot(first).queue).toEqual([]);
  expect(store.snapshot(second)).toBe(otherDraft);
});

test('restoring the text already on screen does not replace the native input', () => {
  const store = new TerminalComposerStore();
  store.setText(first, 'draft');
  store.restore(first, { text: 'draft', composeExpanded: false });
  expect(store.snapshot(first)).toMatchObject({ restoration: 0 });
  store.restore(first, { text: 'from disk', composeExpanded: false });
  expect(store.snapshot(first)).toMatchObject({ restoration: 1, text: 'from disk' });
});

test('the input mode is app-wide and outlives sessions and native resources', () => {
  const store = new TerminalComposerStore();
  store.inputMode.dispatch('compose');
  store.releaseResources();
  store.removeSession('host-1');
  expect(store.inputMode.snapshot()).toEqual({ mode: 'compose', lastOpenMode: 'compose' });
});

test('toggles belong to each pane and reset with a new store', () => {
  const store = new TerminalComposerStore();
  const defaults = store.snapshot(first);
  expect(defaults).toMatchObject({ composeExpanded: false });
  store.setExpanded(first, true);
  store.setText(first, 'keep this draft');
  store.setExpanded(second, true);
  expect(store.snapshot(first)).toMatchObject({ composeExpanded: true, text: 'keep this draft' });
  expect(store.snapshot(second)).toMatchObject({ composeExpanded: true });
  store.setExpanded(second, false);
  expect(store.snapshot(second)).toBe(defaults);
  expect(new TerminalComposerStore().snapshot(first)).toBe(defaults);
});

test.each(['disconnect', 'unmount'] as const)('%s releases attachments while preserving toggles and draft text', cleanup => {
  const store = new TerminalComposerStore();
  const file = attachment(1);
  store.setExpanded(first, true);
  store.setText(first, 'draft');
  store.addAttachment(first, file);
  if (cleanup === 'disconnect') store.retain(new Set());
  else store.releaseResources();
  expect(store.snapshot(first)).toMatchObject({ composeExpanded: true, text: 'draft', attachments: [] });
  expect(file.dispose).toHaveBeenCalledTimes(1);
});

test('permanently removed panes and hosts lose toggles while surviving panes keep theirs', () => {
  const store = new TerminalComposerStore();
  const sibling = terminalRendererKey('host-1', 'terminal-2');
  const defaults = store.snapshot(first);
  store.setExpanded(first, true);
  store.setExpanded(sibling, true);
  store.setExpanded(second, true);
  const otherHost = store.snapshot(second);
  store.retainTerminals(new Set([sibling, second]));
  expect(store.snapshot(first)).toBe(defaults);
  expect(store.snapshot(sibling)).toMatchObject({ composeExpanded: true });
  expect(store.snapshot(second)).toBe(otherHost);
  store.removeSession('host-1');
  expect(store.snapshot(sibling)).toBe(defaults);
  expect(store.snapshot(second)).toBe(otherHost);
});

test('local voice correlation metadata stays in transport while prompt UI and history show the spoken words', () => {
  const store = new TerminalComposerStore();
  const history = jest.fn();
  store.attachSubmissions(async () => {}, history);
  const native = TerminalSubmissionQueue.instances.at(-1)!;
  const wireText = '[Whip local voice 11111111-1111-4111-8111-111111111111; tracking metadata]\nHello agent';
  const message = store.enqueue(first, wireText, [])!;
  expect(message.text).toBe('Hello agent');
  expect(message.pasteEvents).toEqual([wireText]);
  native.project(first, message.id, 'accepted');
  expect(history).toHaveBeenCalledWith('Hello agent');
});
