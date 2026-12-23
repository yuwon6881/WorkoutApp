import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadStepper, stepLoad } from './loadStepper';
import { loadSettingToKg } from './exerciseLoads';

type Case = { name: string; step: number; list?: number[]; from: number | null; down: number | null; up: number | null; max?: number };
const shared: { cases: Case[] } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, '../../../wear/app/src/test/resources/load-steps.json'), 'utf8'));

describe('one press of − or +, as the watch does it', () => {
  it.each(shared.cases)('$name', ({ step, list, max, from, down, up }) => {
    expect(stepLoad(from, -1, { step, list, max })).toBe(down);
    expect(stepLoad(from, 1, { step, list, max })).toBe(up);
  });
});

describe('stepping an exercise', () => {
  const pounds = (value: number) => loadSettingToKg(value, 'lb');

  it('keeps a pound step whole after its trip through kilograms', () => {
    const loads = loadStepper({ stepKg: pounds(5), unit: 'lb', entry: 'external' });
    expect(loads.next(132.28, 1)).toBe(135);
    expect(loads.next(135, 1)).toBe(140);
    expect(loads.toKg(135)).toBeCloseTo(pounds(135), 9);
  });

  it('reaches bodyweight alone from a list of added weights or assistance, but not for a plain load', () => {
    const list = { stepKg: 0, availableLoadsKg: [5, 10], unit: 'kg' as const };
    expect(loadStepper({ ...list, entry: 'added' }).next(5, -1)).toBe(0);
    expect(loadStepper({ ...list, entry: 'assistance' }).next(5, -1)).toBe(0);
    expect(loadStepper({ ...list, entry: 'external' }).next(5, -1)).toBe(5);
  });

  it('steps past rounded pound labels and saves the listed weight exactly', () => {
    const loads = loadStepper({ stepKg: 0, availableLoadsKg: [2.5, 2.501, 5, 12.5], unit: 'lb', entry: 'external' });
    expect(loads.next(5.51, 1)).toBe(11.02);
    expect(loads.next(27.56, -1)).toBe(11.02);
    expect(loads.toKg(27.56)).toBe(12.5);
  });

  it('stops at the heaviest weight that can be logged', () => {
    expect(loadStepper({ stepKg: 2.5, unit: 'kg', entry: 'external' }).next(1000, 1)).toBe(1000);
    expect(loadStepper({ stepKg: pounds(5), unit: 'lb', entry: 'external' }).next(2200, 1)).toBe(2200);
  });
});
