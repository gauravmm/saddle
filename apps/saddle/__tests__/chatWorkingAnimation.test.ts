import { CHAT_TOOL_SHIMMER_PERIOD_MS, CHAT_WORKING_LABEL, CHAT_WORKING_SHIMMER_PERIOD_MS, chatShimmerOpacity } from '../src/lib/chatWorkingAnimation';

test.each([
  [CHAT_WORKING_LABEL, CHAT_WORKING_SHIMMER_PERIOD_MS, true],
  ['Shell', CHAT_TOOL_SHIMMER_PERIOD_MS, false],
])('the %s highlight waits, sweeps smoothly left to right, then rests', (label, period, leavesLettersDim) => {
  const frame = (milliseconds: number) =>
    Array.from(label, (_, index) => chatShimmerOpacity(milliseconds, index, label.length));
  const dim = Array.from(label, () => 0.5);
  // A quiet lead-in and tail separate consecutive sweeps.
  expect(frame(period / 10)).toEqual(dim);
  expect(frame(period - 1)).toEqual(dim);

  const peaks: number[] = [];
  let previous = frame(0);
  for (let ms = 16; ms < period; ms += 16) {
    const current = frame(ms);
    for (let index = 0; index < current.length; index++) {
      expect(Math.abs(current[index] - previous[index])).toBeLessThan(0.12);
    }
    if (Math.max(...current) > 0.95) {
      expect(current.filter(value => value > 0.65).length).toBeGreaterThanOrEqual(2);
      if (leavesLettersDim) expect(Math.min(...current)).toBe(0.5);
      peaks.push(current.indexOf(Math.max(...current)));
    }
    previous = current;
  }
  expect(peaks[0]).toBe(0);
  expect(peaks.at(-1)).toBe(label.length - 1);
  expect(peaks.every((peak, index) => index === 0 || peak >= peaks[index - 1])).toBe(true);
});
