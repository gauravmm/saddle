import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { PersistSectionExpansion, useSectionExpansion } from '../src/hooks/useSectionExpansion';
import { appStorage } from '../src/services/appStorage';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('../src/services/appStorage', () => ({
  appStorage: { getItem: jest.fn(), setItem: jest.fn(async () => {}) },
}));

test('a late settings read cannot undo a tap, and the next visit restores that choice', async () => {
  let finishRead!: (value: string) => void;
  jest.mocked(appStorage.getItem)
    .mockReturnValueOnce(new Promise(resolve => { finishRead = resolve; }))
    .mockResolvedValueOnce('false');
  let section!: ReturnType<typeof useSectionExpansion>;
  function Notifications() {
    section = useSectionExpansion('notifications', true);
    return null;
  }
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(<Notifications />); });
  expect(section.expanded).toBe(true);
  act(() => section.toggleExpanded());
  await act(async () => finishRead('true'));
  expect(section.expanded).toBe(false);
  expect(appStorage.setItem).toHaveBeenCalledWith('whip.notifications.expanded.v1', 'false');
  act(() => renderer.unmount());
  await act(async () => { renderer = create(<Notifications />); });
  expect(section.expanded).toBe(false);
  act(() => section.toggleExpanded());
  expect(section.expanded).toBe(true);
  act(() => renderer.unmount());
});

test('independent recordings can expand sections without reading or changing device preferences', () => {
  jest.clearAllMocks();
  let section!: ReturnType<typeof useSectionExpansion>;
  function Terminal() {
    section = useSectionExpansion('terminal');
    return null;
  }
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(<PersistSectionExpansion.Provider value={false}><Terminal /></PersistSectionExpansion.Provider>); });
  expect(section.expanded).toBe(false);
  act(() => section.toggleExpanded());
  expect(section.expanded).toBe(true);
  expect(appStorage.getItem).not.toHaveBeenCalled();
  expect(appStorage.setItem).not.toHaveBeenCalled();
  act(() => renderer.unmount());
});
