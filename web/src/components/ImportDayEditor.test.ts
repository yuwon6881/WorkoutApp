import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftWorkout, Exercise } from '../types';
import type { ExerciseEditing } from '../lib/exerciseEditScope';
import { DayEditor } from './ImportDayEditor';
import { ReadOnlyDay } from './ReadOnlyDay';

const editing: ExerciseEditing = {
  saveAll: async () => {}, reach: () => ({ block: [], program: [], excluded: [] }), keepWrittenName: true, unsaved: new Map()
};

function makeExercise(override: Partial<Exercise> & { id: string; name: string; muscle: string }): Exercise {
  return {
    slug: override.name.toLowerCase().replace(/\s+/g, '-'),
    loadStepKg: 2.5,
    secondaryMuscles: [],
    category: 'Free Weights',
    equipment: 'Barbell',
    loadModel: 'external',
    isCustom: false,
    aliases: [],
    ...override
  };
}

function renderEditor(warmup = false, readOnly = false, restSeconds: number | null = 120, defaultRestSeconds?: number) {
  const day: DraftWorkout = {
    lineId: 'day-line', week: 1, name: 'Week 1 Upper', focus: null, notes: null,
    exercises: [{
      lineId: 'exercise-line', sourceName: 'Barbell bench press', exerciseId: 'bench-id', notes: null,
      sequenceGroup: '', substitutions: [], sets: [{
        repMin: 6, repMax: 6, targetRpe: warmup ? 8 : null, restSeconds, tempo: null,
        loadText: '70–75% 1RM', notes: null, repsSource: 'extracted', rpeSource: 'inferred',
        restSource: 'extracted', repsText: '6/6', restText: '2 min', rir: warmup ? '2' : null, warmup, sourcePage: 3
      }]
    }],
    block: 'Block 1', phase: 'Base', phaseWeek: 1, isRestDay: false, sourcePage: 3
  };

  if (readOnly) return renderToStaticMarkup(createElement(ReadOnlyDay, {
    day, exercises: [], selectedMuscle: null, onMuscleSelect: () => {}, defaultRestSeconds
  }));
  return renderToStaticMarkup(createElement(DayEditor, {
    day, exercises: [], onChange: async () => {}, editing, getRepRangeMemory: () => new Map()
  }));
}

describe('import set review fields', () => {
  it('distinguishes fixed, disabled, and default rest in read-only workout plans', () => {
    expect(renderEditor(false, true, 240)).toContain('Rest 4m');
    expect(renderEditor(false, true, 0, 90)).toContain('No rest');
    expect(renderEditor(false, true, null)).toContain('Uses default rest');
    expect(renderEditor(false, true, null, 90)).toContain('Rest 1m 30s (default)');
  });

  it('explains when a linked machine build was not specified by the program', () => {
    const plate = makeExercise({ id: 'plate', slug: 'lying-leg-curl', name: 'Plate-Loaded Lying Leg Curl', muscle: 'Posterior chain', aliases: ['Lying Leg Curl'] });
    const stack = makeExercise({ id: 'stack', slug: 'weight-stack-lying-leg-curl', name: 'Weight-Stack Lying Leg Curl', muscle: 'Posterior chain' });
    const day = { lineId: 'd', week: 1, name: 'Day', focus: null, notes: null, block: 'Block 1', phase: null, phaseWeek: 1, isRestDay: false, sourcePage: 1,
      exercises: [{ lineId: 'e', sourceName: 'LYING LEG CURL', exerciseId: 'stack', notes: null, sequenceGroup: '', substitutions: [], sets: [] }] } as DraftWorkout;
    const render = () => renderToStaticMarkup(createElement(DayEditor, { day, exercises: [plate, stack], onChange: async () => {}, editing, getRepRangeMemory: () => new Map() }));
    expect(render()).toContain('The program does not specify the machine type. Check the linked exercise.');
    day.exercises[0].sourceName = 'Weight-Stack Lying Leg Curl';
    expect(render()).not.toContain('The program does not specify the machine type');
  });
  it('retains printed load and compound rep instructions in editable and saved day review', () => {
    for (const readOnly of [false, true]) {
      const markup = renderEditor(false, readOnly);
      expect(markup).toContain('Load: 70–75% 1RM');
      expect(markup).toContain('printed as 6/6');
    }
    expect(renderEditor()).not.toContain('No substitutions available.');
  });
  it('shows the four editable prescription fields without source-value inputs', () => {
    const markup = renderEditor();

    expect(markup).toContain('data-import-field="repMin"');
    expect(markup).toContain('data-import-field="repMax"');
    expect(markup).toContain('data-import-field="targetRpe"');
    expect(markup).toContain('data-import-field="rest"');
    expect(markup).toContain('data-exercise-line="exercise-line"');
    expect(markup).not.toContain('Source reps (verbatim)');
    expect(markup).not.toContain('Source load');
  });

  it('explains warm-up effort without showing a disabled RIR number', () => {
    const markup = renderEditor(true);

    expect(markup).toContain('No target for warm-ups');
    expect(markup).not.toContain('2 RIR');
    expect(markup).not.toContain('class="rpe-control');
  });

  it('displays target muscle group pills for mapped library exercise with primary and secondary overflow', () => {
    const day: DraftWorkout = {
      lineId: 'day-line', week: 1, name: 'Week 1 Upper', focus: null, notes: null,
      exercises: [{
        lineId: 'exercise-line', sourceName: 'BENCH PRESS', exerciseId: 'bench-id', notes: null,
        sequenceGroup: '', substitutions: ['Incline Dumbbell Press'], sets: [{
          repMin: 6, repMax: 6, targetRpe: 8, restSeconds: 120, tempo: null,
          loadText: null, notes: null, repsSource: 'extracted', rpeSource: 'extracted',
          restSource: 'extracted', repsText: '6', restText: '2 min', rir: '2', warmup: false, sourcePage: 1
        }]
      }],
      block: 'Block 1', phase: 'Base', phaseWeek: 1, isRestDay: false, sourcePage: 1
    };

    const exercises: Exercise[] = [
      makeExercise({
        id: 'bench-id', name: 'Barbell bench press', muscle: 'Chest',
        secondaryMuscles: ['Triceps', 'Shoulders']
      }),
      makeExercise({
        id: 'incline-id', name: 'Incline Dumbbell Press', muscle: 'Shoulders',
        secondaryMuscles: ['Chest'], equipment: 'Dumbbell'
      })
    ];

    const markup = renderToStaticMarkup(createElement(DayEditor, {
      day, exercises, onChange: async () => {}, editing, getRepRangeMemory: () => new Map()
    }));

    expect(markup).not.toContain('substitution-label');
    expect(markup).not.toContain('class="substitution-swap-btn"');
    expect(markup).toContain('class="iex-name">Barbell bench press</strong>');
    expect(markup).not.toContain('name="exercise-source-name-exercise-line"');
    expect(markup).toContain('import-exercise-muscles');
    expect(markup).toContain('pill pill-accent">Chest</span>');
    expect(markup).toContain('pill pill-muted">Triceps</span>');
    expect(markup).toContain('pill-overflow');
    expect(markup).toContain('+1</span>');
  });

  it('updates target muscle group display when an exercise is substituted', () => {
    const dayBefore: DraftWorkout = {
      lineId: 'day-line', week: 1, name: 'Week 1 Upper', focus: null, notes: null,
      exercises: [{
        lineId: 'exercise-line', sourceName: 'Barbell bench press', exerciseId: 'bench-id', notes: null,
        sequenceGroup: '', substitutions: ['Incline Dumbbell Press'], sets: []
      }],
      block: 'Block 1', phase: 'Base', phaseWeek: 1, isRestDay: false, sourcePage: 1
    };

    const dayAfter: DraftWorkout = {
      lineId: 'day-line', week: 1, name: 'Week 1 Upper', focus: null, notes: null,
      exercises: [{
        lineId: 'exercise-line', sourceName: 'Incline Dumbbell Press', exerciseId: 'incline-id', notes: null,
        sequenceGroup: '', substitutions: ['Barbell bench press'], sets: []
      }],
      block: 'Block 1', phase: 'Base', phaseWeek: 1, isRestDay: false, sourcePage: 1
    };

    const exercises: Exercise[] = [
      makeExercise({
        id: 'bench-id', name: 'Barbell bench press', muscle: 'Chest',
        secondaryMuscles: ['Triceps']
      }),
      makeExercise({
        id: 'incline-id', name: 'Incline Dumbbell Press', muscle: 'Shoulders',
        secondaryMuscles: ['Chest'], equipment: 'Dumbbell'
      })
    ];

    const markupBefore = renderToStaticMarkup(createElement(DayEditor, {
      day: dayBefore, exercises, onChange: async () => {}, editing, getRepRangeMemory: () => new Map()
    }));
    expect(markupBefore).toContain('pill pill-accent">Chest</span>');
    expect(markupBefore).toContain('pill pill-muted">Triceps</span>');

    const markupAfter = renderToStaticMarkup(createElement(DayEditor, {
      day: dayAfter, exercises, onChange: async () => {}, editing, getRepRangeMemory: () => new Map()
    }));
    expect(markupAfter).toContain('pill pill-accent">Shoulders</span>');
    expect(markupAfter).toContain('pill pill-muted">Chest</span>');
  });
});
