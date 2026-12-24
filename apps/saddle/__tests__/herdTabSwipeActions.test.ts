import {
  herdTabSwipeOffset,
  shouldClaimHerdTabSwipe,
  shouldRevealHerdTabAction,
} from '../src/lib/herdTabSwipeActions';

describe.each([44, 48, 88, 96])('Herd tab swipe actions at width %i', width => {
  it('leaves vertical gestures and the closed row’s right swipe alone', () => {
    expect(shouldClaimHerdTabSwipe(-20, 2, false)).toBe(true);
    expect(shouldClaimHerdTabSwipe(20, 2, false)).toBe(false);
    expect(shouldClaimHerdTabSwipe(20, 2, true)).toBe(true);
    expect(shouldClaimHerdTabSwipe(-20, 19, true)).toBe(false);
    expect(shouldClaimHerdTabSwipe(-8, 0, false)).toBe(false);
  });

  it('bounds the drag from either resting position', () => {
    expect(herdTabSwipeOffset(-40, false, width)).toBe(-40);
    expect(herdTabSwipeOffset(-300, false, width)).toBe(-width);
    expect(herdTabSwipeOffset(40, true, width)).toBe(40 - width);
    expect(herdTabSwipeOffset(300, true, width)).toBe(0);
  });

  it('reveals and hides on a half drag or a deliberate fling', () => {
    expect(shouldRevealHerdTabAction(-width / 2, 0, false, width)).toBe(true);
    expect(shouldRevealHerdTabAction(1 - width / 2, 0, false, width)).toBe(false);
    expect(shouldRevealHerdTabAction(-24, -0.8, false, width)).toBe(true);
    expect(shouldRevealHerdTabAction(-20, -0.8, false, width)).toBe(false);
    expect(shouldRevealHerdTabAction(24, 0.8, true, width)).toBe(false);
    expect(shouldRevealHerdTabAction(20, 0, true, width)).toBe(true);
  });
});
