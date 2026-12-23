import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { XrPresentation } from '../src/stories/XrPresentationJourney';

jest.mock('react-native-css-interop/jsx-runtime', () => jest.requireActual('react/jsx-runtime'));
jest.mock('react-native', () => ({
  ScrollView: 'ScrollView', View: 'View', StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('@react-native-community/slider', () => 'Slider');
jest.mock('lucide-react-native/icons/glasses', () => 'GlassesIcon');
jest.mock('lucide-react-native/icons/scan-line', () => 'ScanLineIcon');
jest.mock('lucide-react-native/icons/smartphone', () => 'PhoneIcon');
jest.mock('../src/components/app-ui', () => ({ ScreenHeader: 'Header', StatusBadge: 'Badge' }));
jest.mock('../src/components/ui/button', () => ({ Button: 'Button' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('../src/theme', () => ({ terminalColors: {}, useTheme: () => ({ colors: {} }) }));

test('simulated pitch can only change in the glasses preview', () => {
  let view!: ReactTestRenderer;
  act(() => { view = create(<XrPresentation initialLayout="phone" simulateTilt />); });
  const control = (label: string) => view.root.findByProps({ children: label }).parent!;
  const slider = () => view.root.findByProps({ accessibilityLabel: 'Simulated head pitch' });
  expect(control('Look up').props.disabled).toBe(true);
  expect(slider().props.disabled).toBe(true);
  expect(control('Set bottom here').props.disabled).toBe(true);
  act(() => { control('Glasses').props.onPress(); });
  expect(slider().props.disabled).toBe(false);
  expect(control('Look up').props.disabled).toBe(false);
  act(() => { control('Look up').props.onPress(); });
  expect(slider().props.value).toBe(12);
  act(() => { control('Phone').props.onPress(); });
  expect(control('Look down').props.disabled).toBe(true);
  act(() => view.unmount());
});
