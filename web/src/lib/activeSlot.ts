import type { DraftExercise, DraftSet, DraftWorkout, ProgramDraft, Program, ProgramProgress, ProgramSummary, SetPrescription, Template } from '../types';

/// The active slot holds one program or one standalone workout. Library items carry no run
/// state: leaving the slot forgets progress, so only the active holder is ever "in progress".
export type SlotItem = { kind: 'program'; program: ProgramSummary } | { kind: 'template'; template: Template };

export function slotItemId(item: SlotItem): string {
  return item.kind === 'program' ? item.program.id : item.template.id;
}

export function slotItemName(item: SlotItem): string {
  return item.kind === 'program' ? item.program.name : item.template.name;
}

/// How big a saved workout or program is, the one line under its name wherever it is shown whole.
export function slotItemSummary(item: SlotItem): string {
  const count = (value: number, one: string) => `${value} ${one}${value === 1 ? '' : 's'}`;
  if (item.kind === 'program') {
    const weeks = new Set(item.program.days.map(day => day.week)).size;
    return `${count(weeks, 'week')} · ${count(item.program.days.filter(day => !day.isRestDay).length, 'workout day')}`;
  }
  const { exercises } = item.template;
  const sets = exercises.reduce((total, exercise) => total + exercise.sets.filter(set => !set.warmup).length, 0);
  return `${count(exercises.length, 'exercise')} · ${count(sets, 'set')}`;
}

export function isProgramFinished(program: ProgramSummary): boolean {
  return program.active && program.lifecycleStatus === 'completed';
}

export function isTemplateFinished(template: Template): boolean {
  return Boolean(template.active && template.activeCompletedAt);
}

export function isSlotItemFinished(item: SlotItem): boolean {
  return item.kind === 'program' ? isProgramFinished(item.program) : isTemplateFinished(item.template);
}

/// Whether moving this item out of the active slot would throw away anything the lifter did,
/// which is what decides if the move needs a confirmation.
export function hasSlotProgress(item: SlotItem): boolean {
  if (item.kind === 'template') return isTemplateFinished(item.template);
  const { program } = item;
  if (!program.active) return false;
  if (isProgramFinished(program)) return true;
  const progress = program.progress;
  if (!progress) return false;
  const firstWeek = program.days.length ? Math.min(...program.days.map(day => day.week)) : progress.currentWeek;
  return progress.passedDays > 0 || progress.currentWeek > firstWeek || progress.currentAttempt > 1;
}

/// The run a program shows while its activation is still in flight: the reported run when there is
/// one, else a fresh first week shaped as the server reports it (only that week's days, so the
/// week meter does not jump from every day of the program to this week's when the answer lands).
export function optimisticRunProgress(program: ProgramSummary): ProgramProgress | null {
  if (program.progress) return program.progress;
  if (program.days.length === 0) return null;
  const firstWeek = Math.min(...program.days.map(day => day.week));
  const days = program.days.filter(day => day.week === firstWeek).map(day => ({
    templateId: day.id,
    status: 'pending' as const,
    isRestDay: day.isRestDay,
    position: day.position
  }));
  return { runId: 'optimistic', currentWeek: firstWeek, currentAttempt: 1, passedDays: 0, totalDays: days.length, days };
}

/// The resistance mode rides along although the editor never shows it: a saved day sends its sets
/// back whole, and the server reads a missing mode as external load, which would quietly turn a
/// bodyweight set into a loaded one.
export function toDraftSet(set: SetPrescription): DraftSet {
  return {
    repMin: set.repMin, repMax: set.repMax, targetRpe: set.targetRpe, restSeconds: set.restSeconds, tempo: set.tempo,
    loadText: set.loadText, notes: set.notes, repsSource: set.repsSource, rpeSource: set.rpeSource, restSource: set.restSource,
    repsText: set.repsText, restText: set.restText, rir: set.rir, warmup: set.warmup, sourcePage: set.sourcePage ?? null,
    ...(set.resistanceMode ? { resistanceMode: set.resistanceMode } : {})
  };
}

/// A saved program read back into the editor's document shape so the library can show it in
/// the same timeline the builder and the program editor use. Ids are stable so expanding a day and
/// re-rendering keep the same rows.
export function programToDraft(program: Program): ProgramDraft {
  const workouts: DraftWorkout[] = [...program.workouts]
    .sort((left, right) => left.week - right.week || left.position - right.position)
    .map(templateToDraft);
  return { programName: program.name, workouts };
}

export function templateToDraft(day: Template): DraftWorkout {
  return {
    lineId: day.id, repeatGroup: day.repeatGroup,
    week: day.week,
    name: day.name,
    focus: day.focus || null,
    notes: day.note || null,
    block: day.block || null,
    phase: day.phase || null,
    phaseWeek: day.phaseWeek,
    isRestDay: day.isRestDay,
    sourcePage: day.sourcePage ?? null,
    exercises: [...day.exercises]
      .sort((left, right) => left.position - right.position)
      .map(exercise => ({
        lineId: exercise.id,
        sourceName: exercise.name,
        ...(exercise.sourceName && exercise.sourceName !== exercise.name
          ? { writtenAs: { name: exercise.sourceName, shown: exercise.name, exerciseId: exercise.exerciseId } } : {}),
        exerciseId: exercise.exerciseId,
        notes: exercise.note || null,
        sets: exercise.sets.map(toDraftSet),
        sequenceGroup: exercise.sequenceGroup,
        substitutions: exercise.substitutions,
        sourcePage: exercise.sourcePage ?? null,
        repeatRole: exercise.repeatRole, slotKey: exercise.slotKey ?? null,
        restSeconds: exercise.restSeconds ?? null,
        demoUrl: exercise.demoUrl ?? null,
        demoLinks: exercise.demoLinks ?? null
      }))
  };
}

/// The name to store. The editor shows the library's name; sent back, that would overwrite the wording
/// the program was written in and make a day nobody touched read as changed, which a past day may not be.
function storedName({ sourceName, exerciseId, writtenAs }: DraftExercise): string {
  return writtenAs && writtenAs.shown === sourceName && writtenAs.exerciseId === exerciseId ? writtenAs.name : sourceName;
}

/// One exercise as the server stores it. Day saves and whole-program saves send the same shape.
export function templateExerciseInput(exercise: DraftExercise) {
  return {
    exerciseId: exercise.exerciseId,
    sourceName: storedName(exercise),
    note: exercise.notes || null,
    sets: exercise.sets,
    sequenceGroup: exercise.sequenceGroup || null,
    substitutions: exercise.substitutions ?? [],
    sourcePage: exercise.sourcePage ?? null,
    repeatRole: exercise.repeatRole, slotKey: exercise.slotKey ?? null,
    restSeconds: exercise.restSeconds ?? null,
    demoUrl: exercise.demoUrl ?? null,
    demoLinks: exercise.demoLinks ?? null
  };
}

/// The template update that saves one edited program day, keeping its revision check.
export function dayTemplateInput(day: DraftWorkout, revision: number) {
  return {
    name: day.name.trim(),
    focus: day.focus?.trim() || null,
    note: day.notes || null,
    block: day.block || null,
    phase: day.phase || null,
    phaseWeek: day.phaseWeek,
    isRestDay: day.isRestDay,
    // Empty clears the group; the server keeps it only when an older client leaves it out.
    repeatGroup: day.repeatGroup?.trim() ?? '',
    revision,
    idempotencyId: crypto.randomUUID(),
    exercises: day.exercises.map(templateExerciseInput)
  };
}
