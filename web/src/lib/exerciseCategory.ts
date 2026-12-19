import type { ExerciseCategory } from '../types';

/// Library groups in display order.
export const EXERCISE_CATEGORIES: readonly ExerciseCategory[] = ['Free Weights', 'Machine', 'Body Weight', 'Bands'];

/// Lower-case letters without a plural s, so Band under Bands counts as the same word.
function letters(value: string) {
  return value.toLowerCase().replace(/[^a-z]/g, '').replace(/s$/, '');
}

/// The equipment worth printing beside an exercise, or null when it says nothing the category
/// does not. "Bodyweight" under Body Weight, "Machine" under Machine and "Band" under Bands are the same fact twice;
/// a blank equipment is left out rather than shown as a placeholder.
export function informativeEquipment(exercise: { category?: string; equipment?: string; loadModel?: string }): string | null {
  const equipment = (exercise.equipment ?? '').trim();
  if (!equipment) return null;
  return letters(equipment) === letters(getExerciseCategory(exercise)) ? null : equipment;
}

/// The data colour that names an exercise category, so a Free Weights, Machine, Body Weight or Bands chip
/// reads the same everywhere. Anything that is not a category (a "Recently trained" heading) gets none.
export type Tone = 'accent' | 'blue' | 'teal' | 'green' | 'amber';
const categoryTones: Record<string, Tone> = { 'Free Weights': 'blue', 'Machine': 'teal', 'Body Weight': 'green', 'Bands': 'amber' };
export function categoryTone(category: string): Tone | undefined {
  return categoryTones[category];
}

export function getExerciseCategory(exercise: { category?: string; equipment?: string; loadModel?: string }): ExerciseCategory {
  if (exercise.category && EXERCISE_CATEGORIES.includes(exercise.category as ExerciseCategory)) {
    return exercise.category as ExerciseCategory;
  }
  const equipment = (exercise.equipment ?? '').trim().toLowerCase();
  if (equipment === 'band' || equipment === 'bands') return 'Bands';
  if (equipment === 'bodyweight' || exercise.loadModel === 'full_bodyweight'
    || exercise.loadModel === 'bodyweight_context_only' || exercise.loadModel === 'reps_only') {
    return 'Body Weight';
  }
  if (equipment === 'machine' || equipment === 'plate-loaded machine' || equipment === 'smith machine' || equipment === 'cable') {
    return 'Machine';
  }
  return 'Free Weights';
}

/// Picking Bodyweight implies the full-bodyweight model and picking Band implies reps only (band
/// tension is not a weight); leaving either takes that implied choice back, so a barbell lift does
/// not stay loadless because Band was tried first. A model chosen for any other equipment is kept.
const IMPLIED_LOAD_MODELS: Record<string, string> = { Bodyweight: 'full_bodyweight', Band: 'reps_only' };
export function loadModelForEquipment(previousEquipment: string, equipment: string, loadModel: string): string {
  const implied = IMPLIED_LOAD_MODELS[equipment];
  const base = IMPLIED_LOAD_MODELS[previousEquipment] === loadModel ? 'external' : loadModel;
  if (implied) return base === 'external' ? implied : base;
  return base;
}
