import type { LoggedSet, Session, SessionExercise, Unit } from '../types';
import { isTimedExercise, showSetDuration } from './setDuration';
import { showActualRir } from './training';
import { showExerciseWeight } from './weightBasis';

function formatSetLoad(set: LoggedSet, exercise: SessionExercise, unit: Unit): string | null {
  if (set.resistanceMode === 'bodyweight') return 'Bodyweight';
  if (set.resistanceMode === 'reps_only') return null;
  if (set.weightKg == null) return null;
  const weight = showExerciseWeight(set.weightKg, unit, exercise);
  if (set.resistanceMode === 'added') return `+${weight}`;
  if (set.resistanceMode === 'assistance') return `${weight} assist`;
  return weight;
}

function formatSetLine(index: number, set: LoggedSet, exercise: SessionExercise, unit: Unit): string {
  const parts: string[] = [];
  const load = formatSetLoad(set, exercise, unit);
  if (load) parts.push(load);
  if (isTimedExercise(exercise)) {
    if (set.durationSeconds != null) parts.push(showSetDuration(set.durationSeconds));
  } else if (set.reps != null) {
    parts.push(`${set.reps} ${set.reps === 1 ? 'rep' : 'reps'}`);
  }
  const effort = showActualRir(set.rir, set.rpe);
  if (effort !== '—') parts.push(effort);
  const label = set.warmup ? `Warm-up ${index + 1}` : `Set ${index + 1}`;
  return `  ${label}: ${parts.length ? parts.join(' · ') : 'Logged'}`;
}

/// Plain-text summary of the sets logged on this device, so a lifter whose saved offline copy
/// expired before syncing can copy or download their work before discarding it.
export function formatWorkoutLogText(session: Session, unit: Unit): string {
  const lines: string[] = [session.name];
  const started = Date.parse(session.startedAt);
  if (Number.isFinite(started)) lines.push(`Started: ${new Date(started).toISOString()}`);
  if (session.note.trim()) lines.push(`Note: ${session.note.trim()}`);

  let loggedAny = false;
  for (const exercise of session.exercises) {
    const doneSets = exercise.sets.filter(set => set.done);
    if (!doneSets.length && !exercise.note.trim()) continue;
    lines.push('', exercise.name);
    if (exercise.note.trim()) lines.push(`  Note: ${exercise.note.trim()}`);
    let warmupIndex = 0;
    let workingIndex = 0;
    for (const set of doneSets) {
      loggedAny = true;
      const number = set.warmup ? warmupIndex++ : workingIndex++;
      lines.push(formatSetLine(number, set, exercise, unit));
    }
  }
  if (!loggedAny) lines.push('', 'No sets logged.');
  return lines.join('\n');
}

export function workoutLogFileName(session: Session): string {
  const slug = session.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workout';
  const date = session.startedAt.slice(0, 10);
  return `${slug}-${date}.txt`;
}

export function downloadWorkoutLog(session: Session, unit: Unit): boolean {
  try {
    const text = formatWorkoutLogText(session, unit);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = workoutLogFileName(session);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}
