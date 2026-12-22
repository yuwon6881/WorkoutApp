import type { Exercise } from '../types';
import { MUSCLE_SIDE } from './muscleFocus';
import { exerciseCredits } from './programMuscles';

/// The catalog files some movements under a group of muscles ("Biceps and forearms"). A thumbnail can
/// frame only one plate, so the movement's own name picks the member it trains.
const GROUP_MEMBERS: Record<string, { fallback: string; byName: [RegExp, string][] }> = {
  'Posterior chain': { fallback: 'Hamstrings', byName: [[/hip thrust|glute|bridge|kickback|pull-through/i, 'Glutes'], [/back extension|good morning|hyper/i, 'Back']] },
  'Biceps and forearms': { fallback: 'Biceps', byName: [[/wrist|forearm|grip|reverse curl/i, 'Forearms']] },
  'Traps, calves, and hips': { fallback: 'Traps', byName: [[/calf|toe press|tibia/i, 'Calves'], [/hip|abduct/i, 'Abductors']] },
  'Adductors and neck': { fallback: 'Adductors', byName: [[/neck/i, 'Neck']] }
};

const isPlate = (muscle: string | undefined): muscle is string => Boolean(muscle && MUSCLE_SIDE[muscle]);

/** The body-map plate that illustrates an exercise, or null when no single plate does (full body). */
export function muscleThumbTarget(exercise: Pick<Exercise, 'name' | 'muscle' | 'secondaryMuscles'>): string | null {
  if (isPlate(exercise.muscle)) return exercise.muscle;
  const group = GROUP_MEMBERS[exercise.muscle];
  if (group) {
    const named = group.byName.find(([pattern]) => pattern.test(exercise.name));
    if (named) return named[1];
    return group.fallback;
  }
  return exercise.secondaryMuscles?.find(isPlate) ?? null;
}

/// The plate a common movement is known for, most specific first. It only picks a picture: the
/// muscle counts read the library (lib/programMuscles.ts) and never these.
const NAMED_MOVEMENTS: [RegExp, string][] = [
  [/calf|calves|toe press/i, 'Calves'],
  [/leg curl|hamstring|romanian|\brdl\b|deadlift|good morning|nordic/i, 'Hamstrings'],
  [/tricep|push-?down|skull|close[- ]grip bench/i, 'Triceps'],
  [/hip thrust|glute|kickback/i, 'Glutes'],
  [/squat|leg press|lunge|leg extension|step-?up/i, 'Quads'],
  [/shoulder|lateral raise|front raise|delt|overhead press|military press|arnold|upright row|face pull|reverse fl/i, 'Shoulders'],
  [/bench|chest|\bfl(y|ies|ye)\b|\bpec\b|push-?up|\bdips?\b|(incline|decline|floor).*press/i, 'Chest'],
  [/\brows?\b|pull-?up|chin-?up|pull-?down|pullover/i, 'Back'],
  [/curl/i, 'Biceps'],
  [/crunch|sit-?up|plank|leg raise|ab wheel|pallof/i, 'Core']
];

/**
 * The plate for a planned or logged line: its library exercise's, or, before the library is on the
 * device, the one its written name states ("Lying leg curl") or is known for ("Bench press").
 */
export function lineThumbMuscle(name: string, exercise: Pick<Exercise, 'name' | 'muscle' | 'secondaryMuscles'> | undefined): string | null {
  if (exercise) return muscleThumbTarget(exercise);
  const stated = [...exerciseCredits(name, undefined)].find(([, weight]) => weight === 1);
  return stated ? stated[0] : NAMED_MOVEMENTS.find(([pattern]) => pattern.test(name))?.[1] ?? null;
}
