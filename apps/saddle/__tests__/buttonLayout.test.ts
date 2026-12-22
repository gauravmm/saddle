import { buttonVariants } from '../src/components/ui/button';

jest.mock('react-native-css-interop/jsx-runtime', () => require('../test-support/cssInteropJsxRuntime'));
jest.mock('react-native', () => ({
  Platform: { select: (options: { default?: unknown }) => options.default },
  Pressable: 'Pressable',
}));
jest.mock(
  '@/src/components/ui/text',
  () => ({
    TextClassContext: jest.requireActual('react').createContext(undefined),
  }),
);
jest.mock(
  '@/src/lib/utils',
  () => ({
    cn: (...values: Array<string | false | null | undefined>) =>
      values.filter(Boolean).join(' '),
  }),
);

const sizeToken = (classNames: string[], axis: 'h' | 'w') =>
  Math.max(0, ...classNames.map(name => Number(new RegExp(`^${axis}-(\\d+)$`).exec(name)?.[1] ?? 0)));

describe('button layout', () => {
  test.each(['default', 'sm', 'lg', 'icon'] as const)(
    'native %s buttons keep a 44pt touch target without tablet-width shrinking',
    size => {
      const classNames = buttonVariants({ size }).split(/\s+/);

      expect(classNames).toEqual(expect.arrayContaining(['min-h-11', 'min-w-11']));
      expect(sizeToken(classNames, 'h')).toBeGreaterThanOrEqual(11);
      if (size === 'icon') expect(sizeToken(classNames, 'w')).toBe(sizeToken(classNames, 'h'));
      expect(classNames.some(className => className.startsWith('sm:'))).toBe(false);
    },
  );
});
