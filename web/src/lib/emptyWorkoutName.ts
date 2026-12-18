/**
 * The name an empty workout starts with: the part of the day it began in, so a history of several
 * unplanned sessions still tells them apart without asking the lifter to type a name first.
 */
export function emptyWorkoutName(startedAt: Date): string {
  const hour = startedAt.getHours();
  if (hour >= 5 && hour < 12) return 'Morning workout';
  if (hour >= 12 && hour < 17) return 'Afternoon workout';
  if (hour >= 17 && hour < 22) return 'Evening workout';
  return 'Night workout';
}
