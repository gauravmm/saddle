import type { ComponentProps } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { HerdScreen, MoreScreen } from '../src/components/deferredScreens';

const mockMoreInitialized = jest.fn();
const mockHerdInitialized = jest.fn();

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('../src/components/MoreScreen', () => {
  mockMoreInitialized();
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    MoreScreen: ({ alertsEnabled }: { alertsEnabled: boolean }) => {
      const [expanded, setExpanded] = React.useState(false);
      return React.createElement('SettingsPage', {
        alertsEnabled,
        expanded,
        onToggle: () => setExpanded(value => !value),
      });
    },
  };
});
jest.mock('../src/components/HerdScreen', () => {
  mockHerdInitialized();
  return { HerdScreen: 'HerdPage' };
});

test('unvisited screens stay uninitialized, while an opened screen retains state and receives updated props', () => {
  expect(mockMoreInitialized).not.toHaveBeenCalled();
  expect(mockHerdInitialized).not.toHaveBeenCalled();
  const props = { alertsEnabled: true } as unknown as ComponentProps<typeof MoreScreen>;
  let view!: ReactTestRenderer;
  try {
    act(() => { view = create(<MoreScreen {...props} />); });
    expect(mockMoreInitialized).toHaveBeenCalledTimes(1);
    expect(mockHerdInitialized).not.toHaveBeenCalled();
    act(() => { view.root.findByType('SettingsPage' as never).props.onToggle(); });
    act(() => view.update(<MoreScreen {...props} alertsEnabled={false} />));
    expect(view.root.findByType('SettingsPage' as never).props).toMatchObject({
      expanded: true,
      alertsEnabled: false,
    });
    expect(mockMoreInitialized).toHaveBeenCalledTimes(1);
    act(() => view.update(<HerdScreen {...{} as ComponentProps<typeof HerdScreen>} />));
    expect(mockHerdInitialized).toHaveBeenCalledTimes(1);
    expect(view.root.findAllByType('HerdPage' as never)).toHaveLength(1);
  } finally {
    act(() => view?.unmount());
  }
});
