jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { usePresentationSize } from '../src/hooks/usePresentationSize';

type Size = ReturnType<typeof usePresentationSize>;
const mockRead = jest.fn<Promise<Size>, []>();
const mockRemove = jest.fn();
let mockPublish: (size: Size) => void;
jest.mock('react-native', () => ({
  Platform: { OS: 'android' },
  PixelRatio: { get: () => 3.25 },
  NativeModules: { WhipDevice: { presentationSize: () => mockRead() } },
  DeviceEventEmitter: {
    addListener: (name: string, publish: (size: Size) => void) => {
      expect(name).toBe('whipPresentationSize');
      mockPublish = publish;
      return { remove: mockRemove };
    },
  },
}));

test('live motion state wins over a late Android snapshot and a stopped stream restores 1080p', async () => {
  const display = { width: 1920, height: 1080 };
  let resolve!: (size: Size) => void;
  mockRead.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  let latest: Size = null;
  function Probe() {
    latest = usePresentationSize();
    return null;
  }
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(<Probe />); });
  act(() => mockPublish({ ...display, tracking: true }));
  await act(async () => { resolve(display); });
  expect(latest).toEqual({ width: 1920 / 3.25, height: 2160 / 3.25, tracking: true });
  act(() => mockPublish({ ...display, tracking: false }));
  expect(latest).toEqual({ width: 1920 / 3.25, height: 1080 / 3.25, tracking: false });
  act(() => mockPublish(null));
  expect(latest).toBeNull();
  act(() => renderer.unmount());
  expect(mockRemove).toHaveBeenCalledTimes(1);
});
