import { describe, expect, it } from 'vitest';
import type { DraftWorkout } from '../types';
import { renumberDayNames } from './dayNames';
import type { Week } from './programDraftWeeks';

const day = (lineId: string, name: string, isRestDay = false) => ({ lineId, name, isRestDay, exercises: [] }) as unknown as DraftWorkout;
const week = (number: number, days: DraftWorkout[]): Week => ({ week: number, sourceWeek: number, weekId: `w${number}`, blockId: 'b', days, block: 'Block 1', phases: [], pages: [] });
const names = (weeks: Week[]) => weeks.map(entry => entry.days.map(item => item.name));
const never = () => false;

describe('days named for their place', () => {
  const one = day('a', 'Day 1');
  const two = day('b', 'Day 2');
  const three = day('c', 'Day 3');

  it('follow the place they are moved to, or that a removed day leaves them', () => {
    expect(names(renumberDayNames([week(1, [one, two, three])], [week(1, [three, one, two])], never))).toEqual([['Day 1', 'Day 2', 'Day 3']]);
    expect(names(renumberDayNames([week(1, [one, two, three])], [week(1, [two, three])], never))).toEqual([['Day 1', 'Day 2']]);
    expect(names(renumberDayNames([week(1, [one, two]), week(2, [day('d', 'Day 1')])], [week(1, [one]), week(2, [day('d', 'Day 1'), two])], never)))
      .toEqual([['Day 1'], ['Day 1', 'Day 2']]);
  });

  it('keep a name of their own, and a number that never was their place', () => {
    const before = [week(1, [day('a', 'Push'), day('b', 'Day 4'), three])];
    expect(names(renumberDayNames(before, [week(1, [before[0].days[1], before[0].days[0], three])], never))).toEqual([['Day 4', 'Push', 'Day 3']]);
  });

  it('leave alone what the run has already passed, and rest days', () => {
    expect(names(renumberDayNames([week(1, [one, two])], [week(1, [two, one])], lineId => lineId === 'b'))).toEqual([['Day 2', 'Day 2']]);
    const rest = day('r', 'Rest day', true);
    expect(names(renumberDayNames([week(1, [rest, two])], [week(1, [two, rest])], never))).toEqual([['Day 1', 'Rest day']]);
  });
});
