import type { Bootstrap, NextWorkoutSummary, Program, ProgramSummary } from '../types';

/// Puts a program the server just answered with where the pages read it, so a saved plan, a skipped day or a
/// restarted week shows at once; the lists are read again behind it.
export function acknowledgeProgram(data: Bootstrap, saved: Program): Bootstrap {
  const summary = programSummary(saved);
  const programs = data.programs.map(program => program.id === saved.id ? { ...program, ...summary } : program);
  if (data.activeProgram?.id !== saved.id || !saved.active) return { ...data, programs };
  const next = summary.days.find(day => day.id === saved.nextTemplateId && !day.isRestDay);
  const nextWorkout: NextWorkoutSummary | null = next
    ? { id: next.id, name: next.name, focus: next.focus, week: next.week, position: next.position, exerciseCount: next.exerciseCount } : null;
  // The launch copy of the program carries no days of its own.
  const { days, completedTemplateIds } = data.activeProgram;
  return { ...data, programs, nextWorkout,
    activeProgram: { ...data.activeProgram, ...summary, ...(days.length ? {} : { days, completedTemplateIds }) } };
}

function programSummary({ workouts, effortRequired: _effortRequired, ...program }: Program): ProgramSummary {
  const week = new Map(program.progress?.days.map(day => [day.templateId, day.status]));
  const completed = new Set(program.completedTemplateIds), skipped = new Set(program.skippedTemplateIds);
  return { ...program, days: workouts.map(day => ({
    id: day.id, name: day.name, focus: day.focus, block: day.block, phase: day.phase, week: day.week, phaseWeek: day.phaseWeek,
    position: day.position, isRestDay: day.isRestDay, exerciseCount: day.exercises.length, sourcePage: day.sourcePage ?? null,
    progressStatus: week.get(day.id) ?? (completed.has(day.id) ? 'completed' : skipped.has(day.id) ? 'skipped' : null)
  })) };
}
