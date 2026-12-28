import { describe, expect, it } from 'vitest';
import { shownFocusAt } from './workoutFocus';

const early = '2026-12-04T08:07:00.000Z';
const late = '2026-12-04T08:09:00.000Z';

describe('the stamp of the exercise on screen', () => {
  it('follows the server back to its own clock for the exercise already shown', () => {
    expect(shownFocusAt({ activeIndex: 1, activeExerciseUpdatedAt: early }, 1, late)).toBe(early);
  });

  it('takes a newer choice of another exercise and ignores an older one', () => {
    expect(shownFocusAt({ activeIndex: 0, activeExerciseUpdatedAt: late }, 1, early)).toBe(late);
    expect(shownFocusAt({ activeIndex: 0, activeExerciseUpdatedAt: early }, 1, late)).toBe(late);
  });

  it('keeps what it has when the stored copy carries no stamp', () => {
    expect(shownFocusAt({ activeIndex: 1, activeExerciseUpdatedAt: null }, 1, late)).toBe(late);
  });
});
