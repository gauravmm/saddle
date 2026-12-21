import { NativePreparedMarkdown } from '../../../packages/react-native-saddle-ssh/src/preparedMarkdown';

const mockNative = {
  prepare: jest.fn(), rewriteImages: jest.fn(),
  dispose: jest.fn(), uniffiDestroy: jest.fn(),
};
jest.mock('../../../packages/react-native-saddle-ssh/src/generated-entry', () => ({
  PreparedMarkdown: jest.fn(() => mockNative),
}));
const view = { revision: 1, rewriteRevision: 0, parts: [{ type: 'markdown', content: 'spoken words', source: '', start: 0 }], imageTargets: [] };

beforeEach(() => {
  Object.values(mockNative).forEach(mock => mock.mockReset());
  mockNative.prepare.mockReturnValue(JSON.stringify(view));
});

test('prepare and dispose manage the native slot cleanly', () => {
  const owner = new NativePreparedMarkdown();
  const prepared = owner.prepare('spoken words', true, 'null');
  expect(prepared.revision).toBe(1);
  expect(mockNative.prepare).toHaveBeenCalledTimes(1);
  owner.dispose();
  expect(mockNative.dispose).toHaveBeenCalledTimes(1);
  expect(mockNative.uniffiDestroy).toHaveBeenCalledTimes(1);
});

test('URI replacements reuse preparation, and removing a replacement restores the original view', () => {
  const owner = new NativePreparedMarkdown();
  const prepared = owner.prepare('spoken words', true, 'null');
  mockNative.rewriteImages.mockReturnValueOnce(JSON.stringify({ ...view, rewriteRevision: 1 }));
  const rewritten = owner.rewrite(prepared, { 'image.png': 'file:///image.png' });
  expect(owner.rewrite(prepared, { 'image.png': 'file:///image.png' })).toBe(rewritten);
  expect(mockNative.prepare).toHaveBeenCalledTimes(1);
  expect(mockNative.rewriteImages).toHaveBeenCalledTimes(1);
  mockNative.rewriteImages.mockReturnValueOnce(JSON.stringify({ ...view, rewriteRevision: 2 }));
  owner.rewrite(prepared, {});
  expect(mockNative.rewriteImages).toHaveBeenLastCalledWith(1, 2, '{}');
});

test('evicted preparations reacquire when rewrite inputs change', () => {
  const owner = new NativePreparedMarkdown();
  const prepared = owner.prepare('spoken words', true, 'null');
  expect(mockNative.prepare).toHaveBeenCalledTimes(1);
  mockNative.rewriteImages.mockReturnValueOnce('null').mockReturnValueOnce(JSON.stringify({ ...view, revision: 2, rewriteRevision: 1 }));
  mockNative.prepare.mockReturnValueOnce(JSON.stringify({ ...view, revision: 2 }));
  const rewritten = owner.rewrite(prepared, { 'image.png': 'file:///image.png' });
  expect(rewritten.revision).toBe(2);
  expect(mockNative.prepare).toHaveBeenCalledTimes(2);
});
