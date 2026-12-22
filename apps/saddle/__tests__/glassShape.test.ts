import { liquidGlassShapeStyle } from '../src/components/glassShape';

describe('liquid glass shape', () => {
  test.each(['rounded-md', 'rounded-lg', 'rounded-xl', 'rounded-full'])(
    'resolves the %s token to a uniform radius',
    token => {
      expect(liquidGlassShapeStyle(`${token} border`)?.borderRadius).toBeGreaterThan(0);
    },
  );

  test('preserves arbitrary full and top-only radii', () => {
    expect(liquidGlassShapeStyle('rounded-[20px]')).toEqual({ borderRadius: 20 });
    expect(liquidGlassShapeStyle('rounded-t-[28px]')).toEqual({
      borderTopLeftRadius: 28,
      borderTopRightRadius: 28,
    });
  });

  test('leaves square surfaces unchanged', () => {
    expect(liquidGlassShapeStyle('border-b')).toBeUndefined();
  });
});
