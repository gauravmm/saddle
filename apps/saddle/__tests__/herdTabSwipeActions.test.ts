import {
  HERD_TAB_ACTION_WIDTH,
  herdTabSwipeOffset,
  shouldClaimHerdTabSwipe,
  shouldRevealHerdTabAction,
} from '../src/lib/herdTabSwipeActions';

describe('Herd tab swipe actions', () => {
  it('leaves vertical gestures and the closed row’s right swipe alone', () => {
    expect(shouldClaimHerdTabSwipe(-20, 2, false)).toBe(true);
    expect(shouldClaimHerdTabSwipe(20, 2, false)).toBe(false);
    expect(shouldClaimHerdTabSwipe(20, 2, true)).toBe(true);
    expect(shouldClaimHerdTabSwipe(-20, 19, true)).toBe(false);
    expect(shouldClaimHerdTabSwipe(-8, 0, false)).toBe(false);
  });

  it('bounds the drag from either resting position', () => {
    expect(herdTabSwipeOffset(-40, false)).toBe(-40);
    expect(herdTabSwipeOffset(-300, false)).toBe(-HERD_TAB_ACTION_WIDTH);
    expect(herdTabSwipeOffset(40, true)).toBe(40 - HERD_TAB_ACTION_WIDTH);
    expect(herdTabSwipeOffset(300, true)).toBe(0);
  });

  it('reveals and hides on a half drag or a deliberate fling', () => {
    expect(shouldRevealHerdTabAction(-HERD_TAB_ACTION_WIDTH / 2, 0, false)).toBe(true);
    expect(shouldRevealHerdTabAction(-40, 0, false)).toBe(false);
    expect(shouldRevealHerdTabAction(-24, -0.8, false)).toBe(true);
    expect(shouldRevealHerdTabAction(-20, -0.8, false)).toBe(false);
    expect(shouldRevealHerdTabAction(24, 0.8, true)).toBe(false);
    expect(shouldRevealHerdTabAction(20, 0, true)).toBe(true);
  });
});
