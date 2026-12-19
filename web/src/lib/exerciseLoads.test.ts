import { describe, expect, it } from 'vitest';
import { availableLoadAtDisplay, describeLoad, describeSource, formatAvailableLoads, loadSettingToKg, nextAvailableDisplayLoad, nextAvailableLoad } from './exerciseLoads';
import { validateExerciseLoads } from './validation';

describe('personal exercise weights', () => {
  it('converts pound equipment without rounding the stored availability', () => {
    const weights = [10, 15, 25].map(value => loadSettingToKg(value, 'lb'));
    expect(formatAvailableLoads(weights, 'lb')).toBe('10, 15, 25');
    expect(formatAvailableLoads(weights, 'kg')).toBe('4.54, 6.8, 11.34');
    expect(loadSettingToKg(2.5, 'kg')).toBe(2.5);
  });
  it('moves across gaps, respects boundaries and tolerates logged conversion rounding', () => {
    expect(nextAvailableLoad(null, [5, 10, 17.5], 1)).toBe(5);
    expect(nextAvailableLoad(11, [5, 10, 17.5], 1)).toBe(17.5);
    expect(nextAvailableLoad(17.5, [5, 10, 17.5], 1)).toBe(17.5);
    expect(nextAvailableLoad(11, [5, 10, 17.5], -1)).toBe(10);
    const weights = [20, 40, 60].map(value => loadSettingToKg(value, 'lb'));
    expect(nextAvailableLoad(Number(weights[1].toFixed(3)), weights, 1)).toBe(weights[2]);
  });
  it('steps past rounded pound labels and saves the selected gym weight exactly', () => {
    const weights = [2.5, 2.501, 5, 12.5];
    expect(nextAvailableDisplayLoad(5.51, weights, 1, 'lb')).toBe(11.02);
    expect(nextAvailableDisplayLoad(27.56, weights, -1, 'lb')).toBe(11.02);
    expect(availableLoadAtDisplay(27.56, weights, 'lb')).toBe(12.5);
  });
  it('matches converted 3-decimal kg display values back to canonical pound list entries', () => {
    const fiveLb = loadSettingToKg(5, 'lb');
    const tenLb = loadSettingToKg(10, 'lb');
    expect(availableLoadAtDisplay(2.268, [fiveLb, tenLb], 'kg')).toBe(fiveLb);
  });
  it('handles unsorted lists and keeps decrement from unknown as null', () => {
    expect(nextAvailableLoad(null, [17.5, 5, 10], -1)).toBeNull();
    expect(nextAvailableLoad(null, [17.5, 5, 10], 1)).toBe(5);
    expect(nextAvailableLoad(11, [17.5, 5, 10], 1)).toBe(17.5);
    expect(nextAvailableLoad(11, [17.5, 5, 10], -1)).toBe(10);
  });
  it('rejects blank, non-finite, negative and oversized inputs', () => {
    expect(validateExerciseLoads('', [0], false)).toBeTruthy();
    expect(validateExerciseLoads('bad', [NaN], false)).toBeTruthy();
    expect(validateExerciseLoads('-1', [-1], false)).toBeTruthy();
    expect(validateExerciseLoads('51', [51], false)).toBeTruthy();
    expect(validateExerciseLoads('5,5', [5, 5], true)).toBeTruthy();
    expect(validateExerciseLoads('5,10', [5, 10], true)).toBeUndefined();
    expect(validateExerciseLoads('0', [0], false)).toBeUndefined();
    expect(validateExerciseLoads('0.0001', [0.0001], false)).toBeTruthy();
    expect(validateExerciseLoads('0.001', [0.001], false)).toBeUndefined();
  });
});

describe('shared weight rules', () => {
  it('says what rule is in use and where it comes from', () => {
    expect(describeLoad(2.5, null, 'kg')).toBe('2.5 kg steps');
    expect(describeLoad(0, null, 'kg')).toBe('Fixed load, progress by reps');
    expect(describeLoad(null, [5, 10], 'kg')).toBe('5, 10 kg');
    expect(describeLoad(null, [2.5, 5, 7.5, 10, 12.5], 'kg')).toBe('5 weights · 2.5–12.5 kg');
    expect(describeSource('equipment', 'cable')).toBe('Cable default');
    expect(describeSource('exercise', null)).toBe("This exercise's setting");
    expect(describeSource('app', 'cable')).toBe('App default');
  });
});
