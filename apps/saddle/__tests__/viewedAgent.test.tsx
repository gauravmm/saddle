import { AppState, Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useViewedAgent } from '../src/hooks/useViewedAgent';

const native = { setViewedAgent: jest.fn() };
function Screen({ foreground, covered, terminal }: { foreground: boolean; covered: boolean; terminal: string; revision: number }) {
  useViewedAgent(native, foreground && !covered ? terminal : undefined);
  return null;
}
test('background, covered and passive updates cannot report a new viewed terminal', () => {
  let renderer: ReactTestRenderer;
  act(() => { renderer = create(<Screen foreground={false} covered={false} terminal="t1" revision={0} />); });
  expect(native.setViewedAgent.mock.calls.filter(([id]) => id)).toEqual([]);
  act(() => { renderer.update(<Screen foreground covered terminal="t1" revision={1} />); });
  expect(native.setViewedAgent.mock.calls.filter(([id]) => id)).toEqual([]);
  act(() => { renderer.update(<Screen foreground covered={false} terminal="t1" revision={2} />); });
  expect(native.setViewedAgent.mock.calls.filter(([id]) => id)).toEqual([['t1']]);
  act(() => { renderer.update(<Screen foreground covered={false} terminal="t1" revision={3} />); });
  expect(native.setViewedAgent.mock.calls.filter(([id]) => id)).toEqual([['t1']]);
  act(() => { renderer.update(<Screen foreground covered={false} terminal="t2" revision={4} />); });
  expect(native.setViewedAgent.mock.calls.at(-2)).toEqual([]);
  expect(native.setViewedAgent.mock.calls.at(-1)).toEqual(['t2']);
  act(() => { renderer.unmount(); });
  expect(native.setViewedAgent.mock.calls.at(-1)).toEqual([]);
});

test('the Android notification shade suspends viewing even while AppState stays active', () => {
  const listeners = new Map<string, () => void>();
  const listen = jest.spyOn(AppState, 'addEventListener').mockImplementation((name, callback) => {
    listeners.set(name, callback);
    return { remove: () => listeners.delete(name) };
  });
  const os = Platform.OS;
  Platform.OS = 'android';
  let renderer!: ReactTestRenderer;
  try {
    act(() => { renderer = create(<Screen foreground covered={false} terminal="t1" revision={0} />); });
    expect(native.setViewedAgent).toHaveBeenLastCalledWith('t1');
    act(() => listeners.get('blur')!());
    native.setViewedAgent.mockClear();
    act(() => renderer.update(<Screen foreground covered={false} terminal="t2" revision={1} />));
    expect(native.setViewedAgent.mock.calls.filter(([id]) => id)).toEqual([]);
    act(() => listeners.get('focus')!());
    expect(native.setViewedAgent).toHaveBeenLastCalledWith('t2');
  } finally {
    act(() => renderer.unmount());
    listen.mockRestore();
    Platform.OS = os;
  }
  expect(listeners.size).toBe(0);
});
