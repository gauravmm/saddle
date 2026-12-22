import {
  contentInsetsWithSessionChrome,
  insetContentPadding,
  TERMINAL_CURSOR_CLEARANCE,
  terminalBottomChromeClearance,
  terminalBottomChromeInset,
  terminalControlBarInset,
  terminalInsetsWithTopPull,
  terminalLatestButtonBottom,
  terminalSessionChromeHeight,
  terminalViewportLayout,
  visualContentInsets,
} from '../src/lib/floatingChrome';

describe('floating chrome geometry', () => {
  test('stacks the control bar, safe area, session rail, and latest button without overlap', () => {
    const safeArea = 34;
    const terminalBottomInset = terminalControlBarInset(safeArea);
    expect(terminalBottomInset).toBeGreaterThanOrEqual(terminalControlBarInset(0) + safeArea);
    expect(terminalSessionChromeHeight(2)).toBeGreaterThan(terminalSessionChromeHeight(1));
    expect(terminalSessionChromeHeight(1)).toBeGreaterThan(0);

    for (const sessionChromeInset of [terminalSessionChromeHeight(1), terminalSessionChromeHeight(2)]) {
      const visible = { sessionChromeInset, sessionChromeVisible: true, terminalBottomInset };
      const hidden = { ...visible, sessionChromeVisible: false };
      expect(terminalBottomChromeClearance(hidden)).toBe(terminalBottomInset);
      expect(terminalBottomChromeClearance(visible)).toBeGreaterThanOrEqual(
        terminalBottomInset + sessionChromeInset,
      );
      expect(terminalLatestButtonBottom(visible)).toBeGreaterThan(terminalBottomChromeClearance(visible));
      expect(terminalLatestButtonBottom(hidden)).toBeGreaterThan(terminalBottomChromeClearance(hidden));
    }
  });

  test('includes safe area, keyboard, and a dynamically measured composer without overlap', () => {
    const controlBarHeight = terminalControlBarInset(34);
    const composerHeight = 112;
    const keyboardInset = 301;
    expect(
      terminalBottomChromeInset({ composerHeight, composerVisible: true, controlBarHeight, keyboardInset }),
    ).toBeGreaterThanOrEqual(keyboardInset + controlBarHeight + composerHeight);
    expect(
      terminalBottomChromeInset({ composerHeight, composerVisible: false, controlBarHeight, keyboardInset: 0 }),
    ).toBe(controlBarHeight);
  });

  test('end-of-list padding clears the terminal controls and visible session rail', () => {
    const base = visualContentInsets(0, terminalControlBarInset(34));
    const sessionChromeInset = terminalSessionChromeHeight(2);
    const insets = contentInsetsWithSessionChrome({ insets: base, sessionChromeInset, sessionChromeVisible: true });
    expect(insets.top).toBe(base.top);
    expect(insets.bottom).toBeGreaterThanOrEqual(base.bottom + sessionChromeInset);
    const padded = insetContentPadding(insets, { top: 16, bottom: 24 });
    expect(padded.top).toBeGreaterThanOrEqual(insets.top + 16);
    expect(padded.bottom).toBeGreaterThanOrEqual(insets.bottom + 24);
  });

  test('keeps a top pull allowance without changing edge-to-edge content insets', () => {
    const contentInsets = visualContentInsets(0, 183);

    expect(terminalInsetsWithTopPull(contentInsets, 55)).toEqual({
      top: 55,
      bottom: 183,
    });
    expect(contentInsets).toEqual({ top: 0, bottom: 183 });
    expect(terminalInsetsWithTopPull({ top: 92, bottom: 183 }, 55)).toEqual({
      top: 92,
      bottom: 183,
    });
  });

  test('moves ordinary terminal input above the keyboard and restores the full canvas when closed', () => {
    const viewportHeight = 800;
    const controlBarHeight = 50;
    const layout = (cursorBottom: number | null, keyboardInset = 300, composerVisible = false) =>
      terminalViewportLayout({
        composerExpanded: false,
        composerHeight: 0,
        composerVisible,
        controlBarHeight,
        cursorBottom,
        keyboardInset,
        topInset: 0,
        viewportHeight,
      });
    const occluded = 300 + controlBarHeight;
    const visibleLimit = viewportHeight - occluded;

    expect(layout(100).terminalTranslateY).toBe(0);
    expect(layout(null).terminalTranslateY).toBe(0);
    expect(layout(visibleLimit - TERMINAL_CURSOR_CLEARANCE).terminalTranslateY).toBe(0);
    let previous = 0;
    for (const cursor of [visibleLimit - TERMINAL_CURSOR_CLEARANCE + 1, 500, 790, 800, 1000]) {
      const { terminalTranslateY } = layout(cursor);
      expect(terminalTranslateY).toBeLessThan(0);
      expect(terminalTranslateY).toBeLessThanOrEqual(previous);
      expect(terminalTranslateY).toBeGreaterThanOrEqual(-occluded);
      if (terminalTranslateY > -occluded) {
        expect(cursor + TERMINAL_CURSOR_CLEARANCE + terminalTranslateY).toBe(visibleLimit);
      }
      previous = terminalTranslateY;
    }
    expect(layout(1000).terminalTranslateY).toBe(-occluded);
    expect(layout(790, 0).terminalTranslateY).toBe(0);
    expect(layout(790, 300, true).terminalTranslateY).toBe(0);
    expect(layout(500).terminalInsets.bottom).toBe(controlBarHeight);
  });
});
