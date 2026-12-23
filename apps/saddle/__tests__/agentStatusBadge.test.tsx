import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StatusBadge } from '../src/components/app-ui';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native-reanimated', () => ({
  __esModule: true, default: { View: 'AnimatedView' }, useAnimatedStyle: (compute: () => object) => compute(),
}));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Circle: 'Circle' }));
jest.mock('lucide-react-native/icons/check', () => 'Check');
jest.mock('lucide-react-native/icons/circle', () => 'CircleIcon');
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('../src/components/GlassSurface', () => ({ useAppGlassEnabled: () => false }));
jest.mock('../src/components/NativeAgentSpinner', () => ({ NativeAgentSpinner: 'Spinner' }));
jest.mock('../src/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('../src/components/ui/button', () => ({ Button: 'Button' }));
jest.mock('../src/components/ui/badge', () => ({ Badge: 'Badge' }));
jest.mock('../src/services/interactionFeedback', () => ({}));
jest.mock('../src/hooks/useDecorativeProgress', () => ({ useDecorativeProgress: () => ({ value: 0 }) }));

test('a finished turn has a filled dot until it becomes an idle check mark', () => {
  let renderer!: ReactTestRenderer;
  act(() => { renderer = create(<StatusBadge status="working" />); });
  try {
    const icons = (type: string) => renderer.root.findAll(node => String(node.type) === type);
    expect(icons('Spinner')).toHaveLength(1);
    act(() => renderer.update(<StatusBadge status="done" />));
    expect(icons('Spinner')).toHaveLength(0);
    expect(icons('Check')).toHaveLength(0);
    expect(icons('CircleIcon')[0].props.fill).not.toBe('none');
    expect(icons('Text')[0].props.children).toBe('status.done');
    act(() => renderer.update(<StatusBadge status="idle" />));
    expect(icons('CircleIcon')).toHaveLength(0);
    expect(icons('Check')).toHaveLength(1);
    expect(icons('Text')[0].props.children).toBe('status.idle');
  } finally {
    act(() => renderer.unmount());
  }
});
