import { describe, expect, it } from 'vitest';
import { weightRange } from './weightRange';

describe('filling in a rack of weights', () => {
  it('lists every weight at an even gap, both ends included', () => {
    expect(weightRange(5, 15, 2.5).weights).toEqual([5, 7.5, 10, 12.5, 15]);
    expect(weightRange(0.1, 0.4, 0.1).weights).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(weightRange(0, 10, 5).weights).toEqual([0, 5, 10]);
  });
  it('never invents a heaviest weight the gap does not reach', () => {
    expect(weightRange(5, 11, 2.5).weights).toEqual([5, 7.5, 10]);
  });
  it('says what to fix when the numbers do not make a rack', () => {
    expect(weightRange(null, 10, 5).problem).toContain('Enter the lightest');
    expect(weightRange(5, 10, 0).problem).toContain('Enter the lightest');
    expect(weightRange(10, 10, 5).problem).toBe('The heaviest weight must be above the lightest.');
    expect(weightRange(0, 1000, 2.5).problem).toBe('That makes 401 weights. A list can hold 200.');
  });
});
