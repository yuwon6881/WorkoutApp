import { localDate } from './training';

/** A month on the calendar sheet: its year and zero-based month, as `Date` counts them. */
export type CalendarMonth = { year: number; month: number };

const DAY_MS = 86_400_000;

function noon(day: string): Date {
  return new Date(`${day}T12:00:00`);
}

/** Monday of the week that holds the given local date. */
export function mondayOf(date: Date): Date {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}

/** How many weeks the week holding `day` lies from the week holding `today` (negative is earlier). */
export function weekOffsetBetween(day: string, today: string): number {
  return Math.round((mondayOf(noon(day)).getTime() - mondayOf(noon(today)).getTime()) / (7 * DAY_MS));
}

/**
 * The month as whole Monday-first weeks: leading and trailing days of the neighbouring months fill
 * the first and last rows, so every row is one week the Overview can show.
 */
export function monthWeeks({ year, month }: CalendarMonth): string[][] {
  const first = mondayOf(new Date(year, month, 1, 12));
  const last = new Date(year, month + 1, 0, 12);
  const weeks: string[][] = [];
  for (const cursor = new Date(first); cursor <= last || weeks.length === 0;) {
    const week: string[] = [];
    for (let index = 0; index < 7; index++) {
      week.push(localDate(cursor));
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** The first and last local dates of a month, for filtering its workouts. */
export function monthBounds({ year, month }: CalendarMonth): { from: string; to: string } {
  return { from: localDate(new Date(year, month, 1, 12)), to: localDate(new Date(year, month + 1, 0, 12)) };
}

export function compareMonths(a: CalendarMonth, b: CalendarMonth): number {
  return a.year === b.year ? a.month - b.month : a.year - b.year;
}

export function addMonths({ year, month }: CalendarMonth, delta: number): CalendarMonth {
  const date = new Date(year, month + delta, 1, 12);
  return { year: date.getFullYear(), month: date.getMonth() };
}

export function monthOf(day: string): CalendarMonth {
  const date = noon(day);
  return { year: date.getFullYear(), month: date.getMonth() };
}

/**
 * The years the sheet offers: from the year of the earliest workout to the current year, newest
 * first. With nothing recorded only the current year is offered.
 */
export function calendarYears(first: string | null, today: string): number[] {
  const current = monthOf(today).year;
  const oldest = first ? Math.min(monthOf(first).year, current) : current;
  return Array.from({ length: current - oldest + 1 }, (_, index) => current - index);
}

/** Keeps a month inside the range that can hold a workout: the earliest workout's month to this month. */
export function clampMonth(value: CalendarMonth, first: string | null, today: string): CalendarMonth {
  const latest = monthOf(today);
  const earliest = first ? monthOf(first) : latest;
  if (compareMonths(value, latest) > 0) return latest;
  if (compareMonths(value, earliest) < 0) return earliest;
  return value;
}
