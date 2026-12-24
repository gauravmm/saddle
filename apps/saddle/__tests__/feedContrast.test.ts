import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { blendDiffColor } from '../src/lib/diffColors';
import terminalPalettes from '../src/lib/terminalPalettes.json';

const normalize = jest.requireActual<(color: string) => number | null>('@react-native/normalize-colors');

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// NativeWind supplies the secondary labels, including the last-seen counter.
function nativeWind(platform: string, dark: boolean, role: string) {
  const files = platform === 'ios' ? ['tailwind.config.js', 'global.css'] : ['global.css'];
  const property = new RegExp(`--${role}['"]?:\\s*['"]?([0-9.]+ [0-9.]+% [0-9.]+%)`);
  const hsl = files.map(file => {
    const source = readFileSync(resolve(__dirname, '..', file), 'utf8');
    const block = source.split('.dark:root')[dark ? 1 : 0];
    return block.match(property)?.[1];
  }).find(Boolean);
  if (!hsl) throw new Error(`Missing ${role} on ${platform}`);
  const rgba = normalize(`hsl(${hsl.replaceAll(' ', ',')})`);
  if (rgba === null) throw new Error(`Invalid ${role} color on ${platform}`);
  return '#' + rgba.toString(16).padStart(8, '0').slice(0, 6);
}

test('terminal display facts match the native canvas and light ANSI text stays legible', () => {
  for (const palette of Object.values(terminalPalettes)) {
    expect(palette.ansi.background).toBe(palette.canvas);
    expect(palette.ansi.foreground).toBe(palette.text);
  }
  const { canvas, ansi } = terminalPalettes.light;
  for (const [name, value] of Object.entries(ansi)) {
    if (name === 'selectionBackground' || name === 'background') continue;
    const contrast = (luminance(canvas) + 0.05) / (luminance(value) + 0.05);
    expect(contrast).toBeGreaterThanOrEqual(4.5);
  }
});

describe.each(['android', 'ios'])('%s feed contrast', platform => {
  afterEach(() => jest.dontMock('react-native'));

  it.each(['light', 'dark'] as const)('small text reaches 4.5:1 in %s mode', scheme => {
    jest.isolateModules(() => {
      jest.doMock('react-native', () => ({ Platform: { OS: platform } }));
      const theme = jest.requireActual<typeof import('../src/theme')>('../src/theme');
      const { listStyles } = jest.requireActual<typeof import('../src/lib/listStyles')>('../src/lib/listStyles');
      const c = theme.resolveTheme(scheme);
      const foreground = nativeWind(platform, scheme === 'dark', 'foreground');
      const bg = nativeWind(platform, scheme === 'dark', 'background');
      const muted = nativeWind(platform, scheme === 'dark', 'muted-foreground');
      const offline = blendDiffColor(c.warning, bg, 0x30 / 255);
      const check = (name: string, text: string, surface: string) => {
        const a = luminance(text);
        const b = luminance(surface);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        if (ratio < 4.5) throw new Error(`${name}: ${text} on ${surface} has contrast ${ratio}:1`);
      };

      for (const surface of [bg, c.surface, c.surfaceRaised, c.blockedContainer, offline]) {
        check('secondary labels and counters', muted, surface);
        check('title', foreground, surface);
      }
      check('offline title and last known status', c.textSecondary, c.surfaceRaised);
      check('offline space counts', c.textSecondary, bg);
      check('search placeholder', c.textTertiary, c.surfaceContainer);
      const shortcut = platform === 'ios' ? nativeWind(platform, scheme === 'dark', 'card') : bg;
      check('machine shortcut', c[listStyles.actionColor], shortcut);
      check('needs attention shortcut', c.blocked, shortcut);
      check('swipe close', nativeWind(platform, scheme === 'dark', 'destructive-foreground'),
        nativeWind(platform, scheme === 'dark', 'destructive'));
      for (const status of ['working', 'idle', 'blocked', 'done', 'unknown']) {
        check(status, theme.statusColor(status, c), status === 'blocked' ? c.blockedContainer : c.surface);
      }
      for (const state of ['connected', 'connecting', 'disconnected', 'error'] as const) {
        check('idle ' + state, theme.sessionTabStatusColor('idle', state, c), c.surface);
      }
      check('blocked count', c.blocked, bg);
      check('done count', c.done, bg);
    });
  });
});
