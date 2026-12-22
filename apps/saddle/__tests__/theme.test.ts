import {
  colorWithAlpha,
  darkColors,
  lightColors,
  resolveTheme,
  sessionTabStatusColor,
  statusColor,
} from '../src/theme';

describe('application theme', () => {
  test('resolves light and dark system themes', () => {
    expect(resolveTheme('light')).toBe(lightColors);
    expect(resolveTheme('dark')).toBe(darkColors);
    expect(resolveTheme(null)).toBe(darkColors);
  });

  test('maps semantic statuses and falls back to the unknown color', () => {
    expect(statusColor('blocked', lightColors)).toBe(lightColors.blocked);
    expect(statusColor('working', darkColors)).toBe(darkColors.working);
    expect(statusColor('unexpected', lightColors)).toBe(lightColors.unknown);
  });

  test('colors idle tab checks by connection state without hiding active agent status', () => {
    for (const palette of [lightColors, darkColors]) {
      expect(sessionTabStatusColor('idle', 'connected', palette)).toBe(palette.done);
      expect(sessionTabStatusColor('idle', 'connecting', palette)).toBe(palette.warning);
      expect(sessionTabStatusColor('idle', 'disconnected', palette)).toBe(palette.idle);
      expect(sessionTabStatusColor('idle', 'error', palette)).toBe(palette.blocked);
      expect(sessionTabStatusColor('idle', undefined, palette)).toBe(palette.idle);

      expect(sessionTabStatusColor('blocked', 'connected', palette)).toBe(palette.blocked);
      expect(sessionTabStatusColor('working', 'connected', palette)).toBe(palette.working);
      expect(sessionTabStatusColor('done', 'connected', palette)).toBe(palette.done);
      expect(sessionTabStatusColor('done', undefined, palette)).toBe(palette.idle);
      expect(sessionTabStatusColor('working', 'error', palette)).toBe(palette.blocked);
      expect(sessionTabStatusColor('working', 'disconnected', palette)).toBe(palette.idle);
    }
  });

  test('adds alpha only to six-digit hex colors', () => {
    expect(colorWithAlpha('#7AA2F7', '80')).toBe('#7AA2F780');
    expect(colorWithAlpha('rgb(122, 162, 247)', '80')).toBe('rgb(122, 162, 247)');
  });
});
