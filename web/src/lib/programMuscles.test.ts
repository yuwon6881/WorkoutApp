import { describe, expect, it } from 'vitest';
import type { Exercise, SetPrescription, TemplateExercise } from '../types';
import { exerciseCredits, exerciseMuscles, exercisesNotTraining, getPlannedMuscleCredits } from './programMuscles';

function catalogExercise(id: string, muscle: string, secondaryMuscles: string[] = []): Exercise {
  return {
    id,
    slug: id,
    name: id,
    muscle,
    secondaryMuscles,
    equipment: 'Barbell',
    aliases: [],
    loadStepKg: 2.5
  };
}

function set(warmup = false): SetPrescription {
  return {
    repMin: 8,
    repMax: 10,
    targetRpe: null,
    restSeconds: null,
    tempo: null,
    loadText: null,
    notes: null,
    repsText: null,
    restText: null,
    rir: null,
    warmup,
    repsSource: 'extracted',
    rpeSource: 'extracted',
    restSource: 'extracted'
  };
}

function workoutExercise(exerciseId: string | null, name: string, sets: SetPrescription[]): TemplateExercise {
  return {
    id: `${name}-slot`,
    exerciseId,
    sourceName: name,
    name,
    note: '',
    position: 0,
    sets,
    sequenceGroup: '',
    substitutions: []
  };
}

describe('getPlannedMuscleCredits', () => {
  it('ranks planned working-set credits and breaks ties by muscle name', () => {
    const result = getPlannedMuscleCredits([
      workoutExercise('bench', 'Barbell Bench Press', [set(), set(), set(true)]),
      workoutExercise('squat', 'Leg Extension', [set(), set()])
    ], [
      catalogExercise('bench', 'Chest', ['Triceps']),
      catalogExercise('squat', 'Quads')
    ]);

    expect(result).toEqual({
      muscles: [
        { muscle: 'Chest', sets: 2 },
        { muscle: 'Quads', sets: 2 },
        { muscle: 'Shoulders', sets: 1 },
        { muscle: 'Triceps', sets: 1 }
      ],
      unattributedExercises: 0
    });
  });

  it('credits catalog and movement secondaries at half weight without duplicating primary work', () => {
    const result = getPlannedMuscleCredits([
      workoutExercise('press', 'Barbell Bench Press', [set(), set(), set()])
    ], [catalogExercise('press', 'Chest', ['Chest', 'Triceps'])]);

    expect(result.muscles).toEqual([
      { muscle: 'Chest', sets: 3 },
      { muscle: 'Shoulders', sets: 1.5 },
      { muscle: 'Triceps', sets: 1.5 }
    ]);
  });

  it('matches compound-bucket and movement credits from the server attribution rules', () => {
    const result = getPlannedMuscleCredits([
      workoutExercise('posterior', 'Romanian Deadlift', [set()]),
      workoutExercise(null, 'Mystery machine exercise', [set()]),
      workoutExercise(null, 'Mystery curl', [set(true)])
    ], [catalogExercise('posterior', 'Posterior chain')]);

    expect(result.muscles).toEqual([
      { muscle: 'Glutes', sets: 1 },
      { muscle: 'Hamstrings', sets: 1 },
      { muscle: 'Back', sets: 0.5 }
    ]);
    expect(result.unattributedExercises).toBe(1);
  });

  it('credits hip abduction to Abductors, from the catalog bucket, a direct primary, or an unmatched name', () => {
    const result = getPlannedMuscleCredits([
      workoutExercise('seated', 'Seated Hip Abduction', [set(), set()]),
      workoutExercise('clam', 'Clamshell', [set()]),
      workoutExercise(null, 'Banded Monster Walk', [set()]),
      workoutExercise('split', 'DB Bulgarian Split Squat', [set(), set()])
    ], [
      catalogExercise('seated', 'Traps, calves, and hips'),
      catalogExercise('clam', 'Abductors'),
      catalogExercise('split', 'Quads', ['Abductors'])
    ]);

    expect(result.muscles).toEqual([
      { muscle: 'Abductors', sets: 5 },
      { muscle: 'Quads', sets: 2 },
      { muscle: 'Glutes', sets: 1 }
    ]);
    expect(result.unattributedExercises).toBe(0);
  });

  it('keeps unmatched names out of the map and does not count warm-up-only prescriptions', () => {
    const result = getPlannedMuscleCredits([
      workoutExercise(null, 'Unmapped unfamiliar movement', [set(), set(true)]),
      workoutExercise('known', 'Known movement', [set(true)])
    ], [catalogExercise('known', 'Chest')]);

    expect(result).toEqual({ muscles: [], unattributedExercises: 1 });
  });

  it('recalculates when a program slot is swapped to another catalog exercise', () => {
    const slot = workoutExercise('chest', 'Press', [set(), set()]);
    const catalog = [catalogExercise('chest', 'Chest'), catalogExercise('legs', 'Quads')];

    expect(getPlannedMuscleCredits([slot], catalog).muscles).toEqual([{ muscle: 'Chest', sets: 2 }]);
    expect(getPlannedMuscleCredits([{ ...slot, exerciseId: 'legs', name: 'Leg Extension' }], catalog).muscles)
      .toEqual([{ muscle: 'Quads', sets: 2 }]);
  });

  it('reads an apostrophe as the server does, so Farmer\'s Walk credits Forearms on both sides', () => {
    expect([...exerciseCredits("Farmer's Walk", undefined).keys()]).toContain('Forearms');
    expect([...exerciseCredits('Farmers Walk', undefined).keys()]).toContain('Forearms');
  });
});

describe('exerciseMuscles', () => {
  const named = (name: string, muscle: string, secondaryMuscles: string[] = []) => exerciseMuscles({ ...catalogExercise(name, muscle, secondaryMuscles), name });

  it('tells the main muscle from the assisting ones, counting what the movement itself brings in', () => {
    expect(named('Cable fly', 'Chest')).toEqual({ main: ['Chest'], assisting: [], whole: false });
    expect(named('Barbell bench press', 'Chest', ['Shoulders'])).toEqual({ main: ['Chest'], assisting: ['Shoulders', 'Triceps'], whole: false });
  });

  it('names the members of a catalog group the movement trains, never the group', () => {
    expect(named('Barbell curl', 'Biceps and forearms').main).toEqual(['Biceps']);
    expect(named('Barbell hip thrust', 'Posterior chain').main).toEqual(['Glutes']);
    // Nothing in the name decides: both are main, and a muscle listed beside them still only assists.
    expect(named('Reverse hyper', 'Posterior chain', ['Back'])).toEqual({ main: ['Hamstrings', 'Glutes'], assisting: ['Back'], whole: false });
  });

  it('says full body where no muscle is known, and keeps a written one that is on no body map', () => {
    expect(named('Garage sled drag', '')).toEqual({ main: ['Full body'], assisting: [], whole: true });
    expect(named('Sandbag clean', 'Full body', ['Traps'])).toEqual({ main: ['Full body'], assisting: ['Traps'], whole: true });
    expect(named('Garage squat', '')).toEqual({ main: ['Glutes'], assisting: [], whole: false });
  });
});

describe('exercisesNotTraining', () => {
  const catalog = [catalogExercise('press', 'Shoulders', ['Triceps']), catalogExercise('pushdown', 'Triceps'), catalogExercise('squat', 'Quads')];
  const items = [
    { lineId: 'a', exerciseId: 'press', sourceName: 'Overhead work', sets: [set()] },
    { lineId: 'b', exerciseId: 'pushdown', sourceName: 'Rope work', sets: [set()] },
    { lineId: 'c', exerciseId: null, sourceName: ' Squat ', sets: [set()] }
  ];

  it('steps back only what does not train the muscle, a lighter share included', () => {
    expect([...exercisesNotTraining(items, 'Triceps', catalog)!]).toEqual(['c']);
    expect([...exercisesNotTraining(items, 'Quads', catalog)!]).toEqual(['a', 'b']);
  });

  it('steps nothing back with no muscle chosen, or once nothing trains it', () => {
    expect(exercisesNotTraining(items, null, catalog)).toBeNull();
    expect(exercisesNotTraining(items.slice(2), 'Triceps', catalog)).toBeNull();
  });
});
