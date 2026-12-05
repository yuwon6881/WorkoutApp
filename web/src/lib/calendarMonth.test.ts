import { describe, expect, it } from 'vitest';
import { addMonths, calendarYears, clampMonth, monthBounds, monthWeeks, weekOffsetBetween } from './calendarMonth';

describe('calendarMonth', () => {
  it('lays a month out as whole Monday-first weeks', () => {
    // December 2026 starts on a Tuesday and ends on a Thursday.
    const weeks = monthWeeks({ year: 2026, month: 11 });
    expect(weeks).toHaveLength(5);
    expect(weeks[0][0]).toBe('2026-11-30');
    expect(weeks.at(-1)!.at(-1)).toBe('2027-01-03');
    expect(weeks.every(week => week.length === 7)).toBe(true);
  });

  it('gives a month that starts on Monday no leading days', () => {
    // June 2026 starts on a Monday.
    expect(monthWeeks({ year: 2026, month: 5 })[0][0]).toBe('2026-06-01');
  });

  it('counts weeks between days, across years and daylight saving changes', () => {
    expect(weekOffsetBetween('2026-12-05', '2026-12-05')).toBe(0);
    expect(weekOffsetBetween('2026-11-30', '2026-12-06')).toBe(0);
    expect(weekOffsetBetween('2026-11-29', '2026-12-05')).toBe(-1);
    expect(weekOffsetBetween('2025-12-31', '2026-12-05')).toBe(-48);
    expect(weekOffsetBetween('2026-03-01', '2026-11-01')).toBe(-35);
  });

  it('offers the years from the earliest workout to now, newest first', () => {
    expect(calendarYears('2024-07-10', '2026-12-05')).toEqual([2026, 2025, 2024]);
    expect(calendarYears(null, '2026-12-05')).toEqual([2026]);
  });

  it('keeps months between the earliest workout and this month', () => {
    expect(clampMonth({ year: 2024, month: 0 }, '2024-07-10', '2026-12-05')).toEqual({ year: 2024, month: 6 });
    expect(clampMonth({ year: 2026, month: 11 }, '2024-07-10', '2026-08-05')).toEqual({ year: 2026, month: 7 });
    expect(clampMonth({ year: 2025, month: 3 }, '2024-07-10', '2026-12-05')).toEqual({ year: 2025, month: 3 });
  });

  it('steps months across year ends and bounds them by their days', () => {
    expect(addMonths({ year: 2026, month: 11 }, 1)).toEqual({ year: 2027, month: 0 });
    expect(addMonths({ year: 2026, month: 0 }, -1)).toEqual({ year: 2025, month: 11 });
    expect(monthBounds({ year: 2028, month: 1 })).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });
});
