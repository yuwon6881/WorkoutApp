/// The server keeps at most this many weights for one exercise or kind of equipment.
export const MAX_LISTED_WEIGHTS = 200;

/// Every weight from the lightest to the heaviest at an even gap, for filling in a dumbbell rack or a
/// cable stack in one go. The heaviest is included only when the gap reaches it, since a weight the
/// rack does not have must never be suggested. Says what to fix instead when the three do not fit.
export function weightRange(from: number | null, to: number | null, every: number | null): { weights: number[]; problem?: string } {
  if (from === null || to === null || every === null || every <= 0)
    return { weights: [], problem: 'Enter the lightest weight, the heaviest weight and the gap between them.' };
  if (to <= from) return { weights: [], problem: 'The heaviest weight must be above the lightest.' };
  const count = Math.floor((to - from) / every + 1e-9) + 1;
  if (count > MAX_LISTED_WEIGHTS)
    return { weights: [], problem: `That makes ${count.toLocaleString()} weights. A list can hold ${MAX_LISTED_WEIGHTS}.` };
  return { weights: Array.from({ length: count }, (_, index) => Number((from + index * every).toFixed(3))) };
}
