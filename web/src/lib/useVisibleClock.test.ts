import { expect, it } from 'vitest';
import { nextTickDelay } from './useVisibleClock';
import { remainingRestSeconds } from './restTimer';

it('ticks exactly when a countdown changes its second, whenever the screen started watching', () => {
  const endsAt = 100_000;
  const rest = { endsAt, pausedRemainingMs: 0, totalSeconds: 90 };
  for (const start of [10_000, 40_250, 99_001]) {
    const at = start + nextTickDelay(start, endsAt);
    expect((endsAt - at) % 1000).toBe(0);
    expect(remainingRestSeconds(rest, at)).toBe((endsAt - at) / 1000);
  }
  // Counting up from a start works the same way.
  expect(nextTickDelay(12_300, 10_000)).toBe(700);
});
