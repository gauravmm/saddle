import { useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ConfirmationPopup } from '../src/components/ConfirmationPopup';
import { TerminalToolbarEditor } from '../src/components/TerminalToolbarEditor';
import { defaultToolbar, type ToolbarLayout } from '../src/lib/terminalToolbar';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native-css-interop', () => ({ createInteropElement: jest.requireActual('react').createElement }));
jest.mock('lucide-react-native/icons/grip-vertical', () => 'Grip');
jest.mock('lucide-react-native/icons/menu', () => 'Menu');
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../src/theme', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../src/components/ConfirmationPopup', () => ({ ConfirmationPopup: 'ConfirmationPopup' }));
jest.mock('../src/components/ui/button', () => ({ Button: 'Button' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));

let tree: ReactTestRenderer;
const changed = jest.fn();
function Harness() {
  const [layout, setLayout] = useState<ToolbarLayout | undefined>(defaultToolbar);
  return <TerminalToolbarEditor layout={layout} onChange={value => {
    changed(value);
    setLayout(value);
  }} onClose={jest.fn()} />;
}

const props = (id: string) => tree.root.findAllByProps({ testID: 'toolbar-' + id })[0]?.props;
const press = (id: string) => act(() => { props(id).onPress(); });
const layout = (): ToolbarLayout => tree.root.findByType(TerminalToolbarEditor).props.layout;
beforeEach(async () => {
  changed.mockClear();
  await act(async () => { tree = create(<Harness />); });
});
afterEach(() => { act(() => tree.unmount()); });

it('drags a new divider within one layout, then removes it and a regular key', () => {
  press('hidden');
  press('add-divider');
  const last = layout().hidden.length - 1;
  const grip = props(`handle-hidden-${last}`);
  act(() => {
    grip.onResponderGrant({ nativeEvent: { pageY: 300 } });
    grip.onResponderMove({ nativeEvent: { pageY: 240 } });
    grip.onResponderRelease();
  });
  expect(layout().hidden[last - 1].key).toBe('divider');
  press(`edit-hidden-${last - 1}`);
  press('remove');
  expect(layout()).toEqual(defaultToolbar());
  press('edit-hidden-0');
  press('remove');
  expect(layout().hidden).toEqual(defaultToolbar().hidden.slice(1));
});

it('filters a modified shortcut and shared tool by agent across layout switches', () => {
  press('add');
  press('key-g');
  press('mod-ctrl');
  press('pin-claude');
  press('save');
  const added = layout().full.at(-1)!;
  expect(added).toMatchObject({ key: 'g', mods: ['ctrl'], pins: ['claude'] });
  expect(props('preview-' + added.id)).toBeUndefined();
  press('agent-claude');
  expect(props('preview-' + added.id)).toBeDefined();
  const tool = layout().tools.findIndex(item => item.key === 'paste');
  press(`edit-tools-${tool}`);
  press('pin-shell');
  press('save');
  press('hidden');
  const preview = 'preview-' + layout().tools[tool].id;
  expect(props(preview)).toBeUndefined();
  press('agent-shell');
  expect(props(preview)).toBeDefined();
  expect(props('preview-' + added.id)).toBeUndefined();
});

it('preserves an accessible reorder on reset cancellation and clears only after confirmation', () => {
  act(() => { props('handle-full-0').onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }); });
  expect(layout().full[1]).toEqual(defaultToolbar().full[0]);
  press('reset');
  act(() => { tree.root.findByType(ConfirmationPopup).props.onCancel(); });
  expect(changed).toHaveBeenCalledTimes(1);
  press('reset');
  act(() => { tree.root.findByType(ConfirmationPopup).props.onConfirm(); });
  expect(changed).toHaveBeenLastCalledWith(undefined);
});
