export const HERD_TAB_ACTION_WIDTH = 96;

export function shouldClaimHerdTabSwipe(dx: number, dy: number, revealed: boolean): boolean {
  if (Math.abs(dx) < 10 || Math.abs(dx) <= Math.abs(dy) * 1.2) return false;
  return revealed || dx < 0;
}

export function herdTabSwipeOffset(dx: number, revealed: boolean, width = HERD_TAB_ACTION_WIDTH): number {
  const start = revealed ? -width : 0;
  return Math.max(-width, Math.min(0, start + dx));
}

export function shouldRevealHerdTabAction(dx: number, vx: number, revealed: boolean, width = HERD_TAB_ACTION_WIDTH): boolean {
  if (Math.abs(dx) >= 24 && Math.abs(vx) >= 0.65) return vx < 0;
  return herdTabSwipeOffset(dx, revealed, width) <= -width / 2;
}
