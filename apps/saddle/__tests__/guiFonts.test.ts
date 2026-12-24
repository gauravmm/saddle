import { Platform } from 'react-native';
import { guiFontFamilies, guiFontFamilyForClasses } from '../src/lib/guiFonts';

describe('GUI font family', () => {
  const os = Platform.OS;
  afterEach(() => { Platform.OS = os; });

  it('leaves iOS text weights to the system family', () => {
    Platform.OS = 'ios';
    expect(guiFontFamilyForClasses('text-base')).toBe('System');
    expect(guiFontFamilyForClasses('font-bold')).toBe('System');
    expect(guiFontFamilyForClasses('font-mono')).toBe(guiFontFamilies.mono);
  });

  it.each([
    ['text-base', guiFontFamilies.regular],
    ['font-medium', guiFontFamilies.medium],
    ['font-semibold', guiFontFamilies.semiBold],
    ['font-bold', guiFontFamilies.bold],
    ['font-extrabold', guiFontFamilies.extraBold],
    ['font-black', guiFontFamilies.black],
  ])('maps %s to its Inter face', (className, expected) => {
    Platform.OS = 'android';
    expect(guiFontFamilyForClasses(className)).toBe(expected);
  });

  it('maps deliberate monospace text to the bundled JetBrains Mono face', () => {
    expect(guiFontFamilyForClasses('font-mono font-black')).toBe(guiFontFamilies.mono);
  });
});
