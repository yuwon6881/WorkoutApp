import type { Week } from './programDraftWeeks';

/// The name of a day that has none of its own: its place in the week.
export const placeName = (index: number): string => `Day ${index + 1}`;

const namedForPlace = (name: string | null, index: number) => name?.trim().toLowerCase() === placeName(index).toLowerCase();

/// Days called only by their place ("Day 2") take the name of the place they stand in now, after one
/// was moved, removed or added between them. A name of its own stays, and so does a number that never
/// was the day's place, since a document may have printed it. `fixed` days belong to the run already.
export function renumberDayNames(before: readonly Week[], after: readonly Week[], fixed: (lineId: string) => boolean): Week[] {
  const placed = new Set(before.flatMap(week => week.days
    .filter((day, index) => !day.isRestDay && !fixed(day.lineId) && namedForPlace(day.name, index))
    .map(day => day.lineId)));
  return after.map(week => ({
    ...week,
    days: week.days.map((day, index) => placed.has(day.lineId) && !namedForPlace(day.name, index) ? { ...day, name: placeName(index) } : day)
  }));
}
