import type { Bootstrap } from '../types';

// Today's workout: explicit server assignment, the active program's next day,
// or the active standalone workout (suppressed if completed) falling back to the first library routine.
export function nextWorkout(data: Bootstrap) {
  if (data.nextWorkout !== undefined) return data.nextWorkout;
  const program = data.activeProgram;
  if (program) return program.days.find(day => day.id === program.nextTemplateId) ?? null;
  const activeTemplate = data.templates?.find(template => template.active && !template.programId) ?? data.templates?.find(template => template.active);
  if (activeTemplate) return activeTemplate.activeCompletedAt ? null : activeTemplate;
  return data.templates?.[0] ?? null;
}

/// The name the starting sheet shows: the day or saved workout the tap came from, as far as the
/// loaded resources know it.
export function planName(data: Bootstrap, templateId: string): string {
  if (data.nextWorkout?.id === templateId) return data.nextWorkout.name;
  const programDay = [data.activeProgram, ...data.programs].flatMap(program => program?.days ?? []).find(day => day.id === templateId);
  return programDay?.name ?? data.templates.find(template => template.id === templateId)?.name ?? 'Workout';
}

/// A workout shown before it starts. `remembered`: opened as the next one from what this device last
/// knew, so the server may still name another.
export type PreviewedWorkout = { id: string; name: string; remembered?: boolean; /** Took the place of another once the server answered. */ moved?: boolean };

/// The preview once the server has said which workout is next: the same one, the one that took its place
/// (it was done on another device, or the plan changed), or none when nothing is queued any more.
export function confirmedPreview(preview: PreviewedWorkout, data: Bootstrap): PreviewedWorkout | null {
  const next = nextWorkout(data);
  if (!next) return null;
  return next.id === preview.id ? { ...preview, remembered: false } : { id: next.id, name: next.name, moved: true };
}
