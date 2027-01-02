/// How far the page has to come down before letting go refreshes it.
export const PULL_TRIGGER_PX = 72;
const MAX_PULL_PX = 120;

/// How far the page comes down for a finger that has moved `travel` pixels: half as far until letting go
/// would refresh, then less and less, so the end of the pull is felt as resistance and not met as a stop.
export function pulled(travel: number): number {
  const half = Math.max(0, travel) * .5;
  if (half <= PULL_TRIGGER_PX) return half;
  const room = MAX_PULL_PX - PULL_TRIGGER_PX;
  return PULL_TRIGGER_PX + room * (1 - 1 / ((half - PULL_TRIGGER_PX) / room + 1));
}
