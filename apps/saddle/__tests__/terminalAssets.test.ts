/** @jest-environment node */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { Script } from 'node:vm';
import { JSDOM } from 'jsdom';

import terminalPalettes from '../src/lib/terminalPalettes.json';
import { TERMINAL_ASSET_KEY, terminalAssetRuntime } from '../test-support/terminalAssetRuntime';

const ANDROID_ASSET = 'android/app/src/main/assets/herdr-terminal.html';
const GENERATOR = 'tools/builds/sync-terminal-assets.ts';
const SCROLLBACK_BURST_LINES = 5000;

function artifact(path: string): string {
  return readFileSync(resolve(__dirname, '..', path), 'utf8');
}

function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map(
    match => match[1],
  );
}

describe('generated terminal artifacts', () => {
  const android = artifact(ANDROID_ASSET);

  test('platform assets are up to date with the source generator', () => {
    expect(() => execFileSync(process.execPath, [GENERATOR, '--check'], {
      cwd: resolve(__dirname, '../../..'),
      stdio: 'pipe',
    })).not.toThrow();
  });

  test('Android packages the terminal mount and serializer script', () => {
    const dom = new JSDOM(android);
    try {
      expect(dom.window.document.getElementById('terminals')).not.toBeNull();
      expect(dom.window.document.querySelector('script[src="addon-serialize.js"]')).not.toBeNull();
    } finally {
      dom.window.close();
    }
  });

  test('Android inline JavaScript compiles', () => {
    const scripts = inlineScripts(android);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      expect(() => new Script(script)).not.toThrow();
    }
  });

  test('transparent xterm reports canvas RGB and sends one subscribed notification per scheme change', async () => {
    const dom = new JSDOM(android, { runScripts: 'outside-only', pretendToBeVisual: true });
    const { window } = dom;
    try {
      // Load the packaged xterm and addons, stubbing only browser layout APIs.
      Object.assign(window, {
        structuredClone, TextDecoder, TextEncoder,
        matchMedia: () => ({ addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }),
        ResizeObserver: class { observe() {} disconnect() {} },
        IntersectionObserver: class { observe() {} disconnect() {} },
      });
      Object.assign(window.HTMLCanvasElement.prototype, {
        getContext: () => ({ measureText: () => ({ width: 8 }), createLinearGradient: () => ({}) }),
      });
      const key = TERMINAL_ASSET_KEY;
      const query = (controls: string, scheme?: 'light' | 'dark') => new Promise<string>(done => {
        let input = '';
        window.ReactNativeWebView.postMessage = (raw: string) => {
          const message = JSON.parse(raw) as { type: string; key: string; data: string };
          if (message.type !== 'input' || message.key !== key) return;
          input += message.data;
          if (input.includes('\x1b]11;')) done(input);
        };
        if (scheme) {
          window.herdrSetScheme(scheme);
          window.herdrSetScheme(scheme);
        }
        window.herdrWrite(key, controls + '\x1b[?996n\x1b]10;?\x07\x1b]11;?\x07');
      });
      window.ReactNativeWebView = { postMessage: jest.fn() };
      for (const script of window.document.scripts) {
        const src = script.getAttribute('src');
        window.eval(src ? artifact('android/app/src/main/assets/' + src) : script.textContent);
      }
      const rgb = (color: string) => color.slice(1).toLowerCase().match(/../g)!.map(pair => pair.repeat(2)).join('/');
      const report = (scheme: 'light' | 'dark') => {
        const { foreground, background } = terminalPalettes[scheme].ansi;
        return '\x1b[?997;' + (scheme === 'light' ? '2' : '1') + 'n'
          + '\x1b]10;rgb:' + rgb(foreground) + '\x1b\\\x1b]11;rgb:' + rgb(background) + '\x1b\\';
      };
      window.herdrSetScheme('light');
      window.herdrCreate(key, 'identity');
      expect(await query('\x1b[?2031h')).toBe(report('light'));
      const surface = window.document.querySelector<HTMLElement>('.xterm')!;
      expect(surface.style.backgroundColor).toMatch(/, 0\)$/);
      expect(await query('\x1b[?2031l', 'dark')).toBe('\x1b[?997;1n' + report('dark'));
      expect(await query('', 'light')).toBe(report('light'));
      expect(window.document.querySelector('.xterm')).toBe(surface);
    } finally {
      window.close();
    }
  });
});

// Execute the generated assets, entering through their public RN/WebView API.
// xterm rendering and DOM layout are fixtures; the generated event handlers,
// inset model, input batching, and message routing execute unchanged.
describe.each([
  ['Android', ANDROID_ASSET],
])('%s generated bridge contract', (platform, asset) => {
  const key = TERMINAL_ASSET_KEY;
  const setup = () => terminalAssetRuntime(asset, 'Android', true);
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('terminal output does not send visual diagnostics or measure their layout unless enabled', async () => {
    const { bridge, report, root, terminal, runAnimationFrame } = await setup();
    const surface = root.querySelector('#terminal-geometry');
    const measure = jest.spyOn(surface, 'getBoundingClientRect');
    report.mockClear();
    const scroll = terminal.onScroll.mock.calls[0][0] as () => void;
    for (let line = 1; line <= SCROLLBACK_BURST_LINES; line += 1) {
      terminal.buffer.active.baseY = line;
      terminal.buffer.active.viewportY = line;
      scroll();
    }
    runAnimationFrame();
    expect(report.mock.calls.filter(([value]) => value.type === 'visual-insets-debug')).toEqual([]);
    expect(measure).not.toHaveBeenCalled();
    bridge.herdrSetVisualInsets(key, { debug: true });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ type: 'visual-insets-debug', maximum: SCROLLBACK_BURST_LINES }));
    bridge.herdrSetVisualInsets(key, { debug: false });
    expect(root.querySelector('#terminal-visual-debug').style.display).toBe('none');
  });

  test('a scrollback burst publishes only the final visual state in one display frame', async () => {
    const { bridge, report, root, terminal, runAnimationFrame } = await setup();
    bridge.herdrSetVisualInsets(key, { debug: true });
    runAnimationFrame();
    const measure = jest.spyOn(root.querySelector('#terminal-geometry'), 'getBoundingClientRect');
    report.mockClear();
    const scroll = terminal.onScroll.mock.calls[0][0] as () => void;
    for (let line = 1; line <= SCROLLBACK_BURST_LINES; line += 1) {
      terminal.buffer.active.baseY = line;
      terminal.buffer.active.viewportY = line;
      scroll();
    }
    expect(report.mock.calls.filter(([value]) => value.type === 'visual-insets-debug')).toEqual([]);
    runAnimationFrame();
    expect(report.mock.calls.filter(([value]) => value.type === 'visual-insets-debug')).toEqual([
      [expect.objectContaining({ type: 'visual-insets-debug', maximum: SCROLLBACK_BURST_LINES })],
    ]);
    expect(measure).toHaveBeenCalledTimes(1);
  });

  test('remote scrollback metadata does not send disabled visual diagnostics', async () => {
    const { bridge, report, root } = await setup();
    const measure = jest.spyOn(root.querySelector('#terminal-geometry'), 'getBoundingClientRect');
    report.mockClear();
    for (let line = 1; line <= SCROLLBACK_BURST_LINES; line += 1) {
      bridge.herdrSetVisualInsets(key, {
        scrollOffsetFromBottom: 0,
        maxScrollOffsetFromBottom: line,
      });
    }
    expect(report.mock.calls.filter(([value]) => value.type === 'visual-insets-debug')).toHaveLength(0);
    expect(measure).not.toHaveBeenCalled();
  });

  test('removing a terminal cancels its pending scroll update', async () => {
    const { bridge, report, root, terminal, runAnimationFrame } = await setup();
    bridge.herdrSetVisualInsets(key, { debug: true });
    runAnimationFrame();
    const measure = jest.spyOn(root.querySelector('#terminal-geometry'), 'getBoundingClientRect');
    terminal.buffer.active.baseY = 1;
    (terminal.onScroll.mock.calls[0][0] as () => void)();
    bridge.herdrRemove(key);
    report.mockClear();
    runAnimationFrame();
    expect(report).not.toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });

  test('Herd can retain the last terminal canvas with input disabled until it is reopened', async () => {
    const { bridge, root } = await setup();
    bridge.herdrActivate(key);
    bridge.herdrActivate(null, key);
    expect(root.classList.contains('presented')).toBe(true);
    expect(root).toHaveProperty('inert', true);
    bridge.herdrActivate(key);
    expect(root).toHaveProperty('inert', false);
    bridge.herdrActivate(null);
    bridge.herdrActivate(null, key);
    expect(root.classList.contains('presented')).toBe(false);
  });

  test('announces a keyed terminal and controls its keyboard without focusing the native textarea', async () => {
    const { bridge, window, terminal } = await setup();
    const messages = () => window.ReactNativeWebView.postMessage.mock.calls.map(([raw]) => JSON.parse(raw));
    expect(messages()).toContainEqual({ type: 'terminal-ready', key, identity: 'identity' });
    bridge.herdrSetKeyboardEnabled(key, true);
    expect(terminal.textarea.readOnly).toBe(true);
    expect(terminal.textarea.inputMode).toBe('none');
    expect(terminal.element.classList.contains('native-input-focus')).toBe(true);
    bridge.herdrSetKeyboardEnabled(key, false);
    expect(terminal.element.classList.contains('native-input-focus')).toBe(false);
    expect(terminal.focus).not.toHaveBeenCalled();
  });

  test('closed-keyboard taps send SGR mouse bytes through the input bridge only when captured', async () => {
    const { bridge, window, terminal, touch } = await setup();
    terminal.cols = 80;
    terminal.rows = 24;
    Object.assign(terminal.element.querySelector('.xterm-screen'), {
      getBoundingClientRect: () => ({ left: 20, top: 80, width: 800, height: 480 }),
    });
    window.ReactNativeWebView.postMessage.mockClear();
    const tap = () => { touch('touchstart', 200); touch('touchend', 200); };
    tap();
    jest.advanceTimersByTime(4);
    expect(window.ReactNativeWebView.postMessage).not.toHaveBeenCalled();
    bridge.herdrSetApplicationMouseCapture(key, true);
    tap();
    jest.advanceTimersByTime(4);
    expect(window.ReactNativeWebView.postMessage.mock.calls.map(([raw]) => JSON.parse(raw))).toEqual([
      { type: 'input', key, identity: 'identity', data: '\u001b[<0;3;7M\u001b[<0;3;7m' },
    ]);
    expect(terminal.focus).not.toHaveBeenCalled();
  });

  test('the local viewport controls jump visibility through live output, a swipe and a jump', async () => {
    const { bridge, report, terminal, touch } = await setup();
    bridge.herdrConfigure(key, { localScrollback: true });
    const buffer = terminal.buffer.active;
    buffer.viewportY = buffer.baseY = 10;
    terminal.scrollToBottom.mockImplementation(() => { buffer.viewportY = buffer.baseY; });
    const insets = { bottom: 84, scrollOffsetFromBottom: 0, maxScrollOffsetFromBottom: 10 };
    bridge.herdrSetVisualInsets(key, insets);
    touch('touchstart', 200);
    touch('touchmove', 216);
    touch('touchend', 216);
    bridge.herdrScrollToVisualBottom(key);
    bridge.herdrSetVisualInsets(key, { ...insets, bottom: 120, scrollOffsetFromBottom: 1 });
    expect(report.mock.calls.filter(([message]) => message.type === 'visual-scroll-state')
      .map(([message]) => message.atVisualBottom)).toEqual([true, false, true]);
  });

  test('swipes report scroll coordinates and visual-bottom transitions with inset geometry', async () => {
    const { bridge, report, root, touch } = await setup();
    bridge.herdrSetVisualInsets(key, {
      top: 0, bottom: 140, geometryBottomInset: 40,
      scrollOffsetFromBottom: 5, maxScrollOffsetFromBottom: 10,
    });
    expect(root.querySelector('#terminal-geometry').style.setProperty)
      .toHaveBeenCalledWith('--terminal-geometry-bottom', '40px');
    expect(report).toHaveBeenCalledWith({ type: 'visual-scroll-state', identity: 'identity', atVisualBottom: false });
    report.mockClear();
    touch('touchstart', 200);
    touch('touchmove', 216);
    touch('touchend', 216);
    expect(report).toHaveBeenCalledWith({ type: 'scroll', identity: 'identity', direction: 'up', lines: 1, column: 5, row: 13 });
    bridge.herdrScrollToVisualBottom(key);
    expect(root.querySelector('#terminal-geometry').style.setProperty)
      .toHaveBeenLastCalledWith('--terminal-visual-offset', '-100px');
    expect(report).toHaveBeenCalledWith({ type: 'visual-scroll-state', identity: 'identity', atVisualBottom: true });
  });

  test('captured swipes generate wheel input instead of scrollback messages', async () => {
    const { bridge, report, touch } = await setup();
    bridge.herdrSetApplicationMouseCapture(key, true);
    report.mockClear();
    touch('touchstart', 200);
    touch('touchmove', 216);
    touch('touchend', 216);
    jest.advanceTimersByTime(4);
    expect(report).toHaveBeenCalledWith({ type: 'input', identity: 'identity', data: '\u001b[<64;6;14M' });
    expect(report.mock.calls.filter(([message]) => message.type === 'scroll')).toEqual([]);
  });

  test('snapshots serialize written output and removal stops further calls', async () => {
    const { bridge, window, serialize, terminal } = await setup();
    bridge.herdrConfigure(key, { offlineCache: true, scrollback: 2000 });
    bridge.herdrWrite(key, 'output');
    expect(terminal.write).toHaveBeenCalledWith('output', expect.any(Function));
    bridge.herdrSnapshot(key, 'background');
    expect(serialize).toHaveBeenCalledWith({ scrollback: 2000 });
    expect(window.ReactNativeWebView.postMessage.mock.calls.map(([raw]) => JSON.parse(raw)))
      .toContainEqual(expect.objectContaining({ type: 'cache-snapshot', key, reason: 'background', transcript: 'serialized terminal' }));
    bridge.herdrRemove(key);
    expect(terminal.dispose).toHaveBeenCalledTimes(1);
    terminal.write.mockClear();
    bridge.herdrWrite(key, 'late output');
    expect(terminal.write).not.toHaveBeenCalled();
  });
});
