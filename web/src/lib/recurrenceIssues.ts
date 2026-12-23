import type { DraftWorkout, ProgramDraft } from '../types';
import { writtenMovementKey } from './draftExerciseSwap';
import { workoutLabel } from './draftRecurrence';

const clean = (value: string | null | undefined) => value?.trim() || null;

type LinkedRow = { key: string; movement: string; slot: string };

const linkKey = (group: string, role: string) => `${group}\u001f${role}`;

function linkedRows(draft: Pick<ProgramDraft, 'workouts'>): LinkedRow[] {
  return draft.workouts.filter(day => !day.isRestDay).flatMap(day => day.exercises.flatMap(exercise => {
    const [group, role] = [clean(day.repeatGroup), clean(exercise.repeatRole)];
    return group && role ? [{ key: linkKey(group, role), movement: writtenMovementKey(exercise), slot: exercise.slotKey ?? exercise.lineId }] : [];
  }));
}

/// The links a saved program may keep although they name different exercises: the ones it already
/// has, and the ones an exercise kept while it was swapped. Neither is a mislabelled link, and a
/// change never travels along them (`draftRecurrence.ts`).
function keptLinks(draft: Pick<ProgramDraft, 'workouts'>, saved: Pick<ProgramDraft, 'workouts'>): (key: string, movement: string) => boolean {
  const stored = linkedRows(saved);
  const slots = new Set(stored.map(row => `${row.key}\u001f${row.slot}`));
  const kept = new Set([...stored, ...linkedRows(draft).filter(row => slots.has(`${row.key}\u001f${row.slot}`))].map(row => `${row.key}\u001f${row.movement}`));
  return (key, movement) => kept.has(`${key}\u001f${movement}`);
}

/// Ambiguous recurrence links, in the server's words (`api/Services/RepeatLinks.cs`), so the editor
/// names them before saving refuses them: a link used twice on one day, or one day group and link
/// naming different exercises. Of a saved program only the links an edit introduces are held to that.
export function recurrenceIssues(draft: Pick<ProgramDraft, 'workouts'>, saved?: Pick<ProgramDraft, 'workouts'>): string[] {
  return recurrenceProblems(draft, saved).map(problem => problem.message);
}

/// One ambiguous link and the days that hold it, so a review can point at them.
export type RecurrenceProblem = { message: string; role: string; dayIds: string[] };

export function recurrenceProblems(draft: Pick<ProgramDraft, 'workouts'>, saved?: Pick<ProgramDraft, 'workouts'>): RecurrenceProblem[] {
  const kept = saved ? keptLinks(draft, saved) : () => false;
  const issues: RecurrenceProblem[] = [];
  const holders = new Map<string, Map<string, DraftWorkout>>();
  for (const day of draft.workouts.filter(workout => !workout.isRestDay)) {
    const roles = day.exercises.map(exercise => clean(exercise.repeatRole)).filter((role): role is string => !!role);
    for (const role of new Set(roles.filter((role, index) => roles.indexOf(role) !== index)))
      issues.push({ message: `${workoutLabel(day)} uses the exercise link "${role}" more than once. Give each exercise its own link.`, role, dayIds: [day.lineId] });
    const group = clean(day.repeatGroup);
    if (!group) continue;
    for (const exercise of day.exercises) {
      const role = clean(exercise.repeatRole);
      if (!role) continue;
      const key = linkKey(group, role);
      const byMovement = holders.get(key) ?? new Map<string, DraftWorkout>();
      if (!byMovement.has(writtenMovementKey(exercise))) byMovement.set(writtenMovementKey(exercise), day);
      holders.set(key, byMovement);
    }
  }
  for (const [key, byMovement] of holders) {
    if (byMovement.size < 2 || [...byMovement.keys()].every(movement => kept(key, movement))) continue;
    const [group, role] = key.split('\u001f');
    issues.push({
      message: `Day group "${group}" links "${role}" to different exercises (${[...byMovement.values()].map(workoutLabel).join(', ')}). Use a different link for a different exercise.`,
      role,
      dayIds: draft.workouts.filter(day => !day.isRestDay && clean(day.repeatGroup) === group
        && day.exercises.some(exercise => clean(exercise.repeatRole) === role)).map(day => day.lineId)
    });
  }
  return issues;
}
