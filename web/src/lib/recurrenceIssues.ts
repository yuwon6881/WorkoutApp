import type { DraftWorkout, ImportDraft } from '../types';
import { writtenMovementKey } from './draftExerciseSwap';
import { workoutLabel } from './draftRecurrence';

const clean = (value: string | null | undefined) => value?.trim() || null;

/// Ambiguous recurrence links, in the server's words (`api/Services/RepeatLinks.cs`), so the editor
/// names them before saving refuses them: a link used twice on one day, or one day group and link
/// naming different exercises.
export function recurrenceIssues(draft: Pick<ImportDraft, 'workouts'>): string[] {
  const issues: string[] = [];
  const holders = new Map<string, Map<string, DraftWorkout>>();
  for (const day of draft.workouts.filter(workout => !workout.isRestDay)) {
    const roles = day.exercises.map(exercise => clean(exercise.repeatRole)).filter((role): role is string => !!role);
    for (const role of new Set(roles.filter((role, index) => roles.indexOf(role) !== index)))
      issues.push(`${workoutLabel(day)} uses the exercise link "${role}" more than once. Give each exercise its own link.`);
    const group = clean(day.repeatGroup);
    if (!group) continue;
    for (const exercise of day.exercises) {
      const role = clean(exercise.repeatRole);
      if (!role) continue;
      const key = `${group}\u001f${role}`;
      const byMovement = holders.get(key) ?? new Map<string, DraftWorkout>();
      if (!byMovement.has(writtenMovementKey(exercise))) byMovement.set(writtenMovementKey(exercise), day);
      holders.set(key, byMovement);
    }
  }
  for (const [key, byMovement] of holders) {
    if (byMovement.size < 2) continue;
    const [group, role] = key.split('\u001f');
    issues.push(`Day group "${group}" links "${role}" to different exercises (${[...byMovement.values()].map(workoutLabel).join(', ')}). Use a different link for a different exercise.`);
  }
  return issues;
}
