import { describe, expect, it } from 'vitest';
import { emptyWorkoutName } from './emptyWorkoutName';

const at = (hour: number) => new Date(2026, 11, 18, hour, 30);

describe('emptyWorkoutName', () => {
  it('names the part of the day the workout started in', () => {
    expect(emptyWorkoutName(at(5))).toBe('Morning workout');
    expect(emptyWorkoutName(at(11))).toBe('Morning workout');
    expect(emptyWorkoutName(at(12))).toBe('Afternoon workout');
    expect(emptyWorkoutName(at(17))).toBe('Evening workout');
    expect(emptyWorkoutName(at(22))).toBe('Night workout');
    expect(emptyWorkoutName(at(2))).toBe('Night workout');
  });
});
