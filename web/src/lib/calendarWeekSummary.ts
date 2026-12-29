import type { WorkoutActivityItem } from '../types';

export type TrainingTotals = { sessions: number; workingSets: number | null; trainingMinutes: number | null };
export type CalendarWeekSummary = { from: string; to: string; totals: TrainingTotals | null };

export function calendarWeekTotals(activity: WorkoutActivityItem[], from: string, to: string): TrainingTotals {
  const completed = activity.filter(item => item.status === 'completed' && item.date >= from && item.date <= to);
  return {
    sessions: completed.length,
    workingSets: completed.every(item => item.workingSets != null)
      ? completed.reduce((total, item) => total + item.workingSets!, 0) : null,
    trainingMinutes: completed.every(item => item.trainingMinutes != null)
      ? completed.reduce((total, item) => total + item.trainingMinutes!, 0) : null
  };
}

export function calendarWeekLabel(from: string, to: string): string {
  const date = (day: string) => new Date(`${day}T12:00:00`);
  const start = date(from);
  const end = date(to);
  // A week spanning New Year would otherwise read as if both ends fell in the closing year.
  const startOptions: Intl.DateTimeFormatOptions = start.getFullYear() === end.getFullYear()
    ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' };
  return `${start.toLocaleDateString('en', startOptions)} – ${end.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

/// How far from today a week can lie and still be told apart by its days alone.
const NEAR_WEEKS = 26;

/// The calendar bar's short range: "Nov 2 – 8", "Dec 28 – Jan 3". The year follows once, and only where
/// the days alone could be mistaken for a nearer week's: outside this year and half a year or more away
/// ("Nov 3 – 9, 2025"). A week across New Year is named by the year it ends in.
export function calendarWeekRange(from: string, to: string, today: string): string {
  const date = (day: string) => new Date(`${day}T12:00:00`);
  const start = date(from);
  const end = date(to);
  const day = (value: Date) => value.toLocaleDateString('en', { month: 'short', day: 'numeric' });
  const range = `${day(start)} – ${start.getMonth() === end.getMonth() ? end.getDate() : day(end)}`;
  const now = date(today);
  const thisYear = start.getFullYear() === now.getFullYear() && end.getFullYear() === now.getFullYear();
  const near = Math.abs(start.getTime() - now.getTime()) < NEAR_WEEKS * 7 * 86_400_000;
  return thisYear || near ? range : `${range}, ${end.getFullYear()}`;
}

/// Where a shown week sits relative to this one, in words.
export function calendarWeekRelative(offset: number): string {
  if (offset === 0) return 'This week';
  if (offset === -1) return 'Last week';
  if (offset === 1) return 'Next week';
  const weeks = Math.abs(offset);
  // Past two months a week count is hard to picture; the calendar sheet jumps that far in one tap.
  const years = Math.floor(weeks / 52.18);
  const span = weeks <= 8 ? `${weeks} weeks`
    : weeks < 52 ? `${Math.round(weeks / 4.345)} months`
      : years <= 1 ? 'a year' : `${years} years`;
  if (weeks >= 52) return offset < 0 ? `Over ${span} ago` : `In over ${span}`;
  return offset < 0 ? `${span} ago` : `In ${span}`;
}
