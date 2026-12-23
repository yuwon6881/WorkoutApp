import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Exercise } from '../types';
import { getExerciseCategory } from '../lib/exerciseCategory';
import { buildExerciseSearchIndex, searchExerciseScores } from '../lib/exerciseSearch';
import { ExerciseLibrary, hasActiveExerciseFilters } from './Exercises';

// Nothing trained yet, already known.
vi.mock('./useLastPerformed', () => ({ useLastPerformedRead: () => ({ map: new Map(), settled: true }) }));

const sampleExercises: Exercise[] = [
  { id: 'ex-bench', slug: 'bench', name: 'Barbell bench press', muscle: 'Chest', equipment: 'Barbell', aliases: [], loadStepKg: 2.5, category: 'Free Weights' },
  { id: 'ex-incline-db', slug: 'incline-db', name: 'Incline Dumbbell Press', muscle: 'Chest', equipment: 'Dumbbell', aliases: [], loadStepKg: 2, category: 'Free Weights' },
  { id: 'ex-chest-press-machine', slug: 'chest-press-mach', name: 'Machine Chest Press', muscle: 'Chest', equipment: 'Machine', aliases: [], loadStepKg: 5, category: 'Machine' },
  { id: 'ex-pushup', slug: 'pushup', name: 'Push-up', muscle: 'Chest', equipment: 'Bodyweight', aliases: [], loadStepKg: 0, loadModel: 'full_bodyweight', category: 'Body Weight' },
  { id: 'ex-cable-crossover', slug: 'cable-crossover', name: 'Cable Crossover', muscle: 'Chest', equipment: 'Cable', aliases: [], loadStepKg: 2.5, category: 'Machine' },
  { id: 'ex-squat', slug: 'squat', name: 'Barbell Back Squat', muscle: 'Quads', equipment: 'Barbell', aliases: [], loadStepKg: 2.5, category: 'Free Weights' },
  { id: 'ex-leg-press', slug: 'leg-press', name: 'Leg Press', muscle: 'Quads', equipment: 'Machine', aliases: [], loadStepKg: 10, category: 'Machine' },
  { id: 'ex-pullup', slug: 'pullup', name: 'Pull-up', muscle: 'Back', equipment: 'Bodyweight', aliases: [], loadStepKg: 0, loadModel: 'full_bodyweight', category: 'Body Weight' }
];

describe('getExerciseCategory', () => {
  it('correctly categorizes exercises by equipment, load model, or explicit category', () => {
    expect(getExerciseCategory({ equipment: 'Barbell' })).toBe('Free Weights');
    expect(getExerciseCategory({ equipment: 'Dumbbell' })).toBe('Free Weights');
    expect(getExerciseCategory({ equipment: 'EZ-Bar' })).toBe('Free Weights');
    expect(getExerciseCategory({ equipment: 'Plate' })).toBe('Free Weights');

    expect(getExerciseCategory({ equipment: 'Machine' })).toBe('Machine');
    expect(getExerciseCategory({ equipment: 'Smith Machine' })).toBe('Machine');
    expect(getExerciseCategory({ equipment: 'Cable' })).toBe('Machine');

    expect(getExerciseCategory({ equipment: 'Bodyweight' })).toBe('Body Weight');
    expect(getExerciseCategory({ equipment: 'Band' })).toBe('Bands');
    expect(getExerciseCategory({ equipment: '', loadModel: 'full_bodyweight' })).toBe('Body Weight');
    expect(getExerciseCategory({ equipment: '', loadModel: 'reps_only' })).toBe('Body Weight');

    expect(getExerciseCategory({ category: 'Machine', equipment: 'Barbell' })).toBe('Machine');
    expect(getExerciseCategory({ category: 'Body Weight', equipment: 'Dumbbell' })).toBe('Body Weight');
  });
});

describe('ExerciseLibrary UI and grouping', () => {
  it('pins the current exercise at the top with a disabled Current status when swapping', () => {
    const markup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises,
      action: 'swap',
      currentExerciseId: 'ex-bench',
      onSelect: () => {}
    }));

    // Current exercise section is shown at the top
    expect(markup).toContain('Current exercise');
    expect(markup).toContain('picker-card-current');
    expect(markup).toContain('picker-current-btn');
    expect(markup).toContain('aria-label="Current exercise: Barbell bench press"');
    expect(markup).toContain('disabled=""');

    // Title has title tooltip attribute
    expect(markup).toContain('title="Barbell bench press"');
  });

  it('lists what the program document suggests in its own section when swapping, once', () => {
    const markup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises, action: 'swap', currentExerciseId: 'ex-bench', onSelect: () => {},
      preferredNames: ['Push-up', 'Machine chest press', 'Reverse hyper']
    }));
    expect(markup).toContain('Recommended in your program');
    // Each suggestion appears once: in the section, not again in its category group.
    expect(markup.match(/aria-label="Swap Push-up"/g)).toHaveLength(1);
    expect(markup.match(/aria-label="Swap Machine Chest Press"/g)).toHaveLength(1);
    // A suggestion the library does not have is named rather than dropped.
    expect(markup).toContain('not in the library: Reverse hyper');
    expect(markup.indexOf('Recommended in your program')).toBeLessThan(markup.indexOf('aria-label="Swap Incline Dumbbell Press"'));
  });

  it('shows no recommended section without suggestions or outside a swap', () => {
    const swapWithout = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises, action: 'swap', currentExerciseId: 'ex-bench', onSelect: () => {} }));
    const addWith = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises, action: 'add', onSelect: () => {}, preferredNames: ['Push-up'] }));
    expect(swapWithout).not.toContain('Recommended in your program');
    expect(addWith).not.toContain('Recommended in your program');
  });

  it('recommends both machine builds for a generic name, but only the named build when explicit', () => {
    const machines: Exercise[] = [
      { ...sampleExercises[6], id: 'plate', slug: 'lying-leg-curl', name: 'Plate-Loaded Lying Leg Curl', aliases: ['Lying Leg Curl', 'Plate-Loaded Curl Lying'] },
      { ...sampleExercises[6], id: 'stack', slug: 'weight-stack-lying-leg-curl', name: 'Weight-Stack Lying Leg Curl', aliases: ['Selectorized Lying Leg Curl'] }
    ];
    const render = (name: string, currentExerciseId = 'ex-bench') => renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: [...sampleExercises, ...machines], action: 'swap', currentExerciseId, onSelect: () => {}, preferredNames: [name]
    }));
    const generic = render('Lying Leg Curl');
    const section = generic.slice(generic.indexOf('Recommended in your program'), generic.indexOf('aria-label="Free Weights exercises"'));
    expect(section).toContain('Swap Plate-Loaded Lying Leg Curl');
    expect(section).toContain('Swap Weight-Stack Lying Leg Curl');
    const explicit = render('Plate-Loaded Lying Leg Curl');
    const explicitSection = explicit.slice(explicit.indexOf('Recommended in your program'), explicit.indexOf('aria-label="Free Weights exercises"'));
    expect(explicitSection).toContain('Swap Plate-Loaded Lying Leg Curl');
    expect(explicitSection).not.toContain('Swap Weight-Stack Lying Leg Curl');
    const alias = render('Plate-Loaded Curl Lying');
    expect(alias.slice(alias.indexOf('Recommended in your program'), alias.indexOf('aria-label="Free Weights exercises"'))).not.toContain('Swap Weight-Stack Lying Leg Curl');
    expect(render('Lying Leg Curl', 'plate')).toContain('Recommended in your program');
  });

  it('prioritizes the current exercise category in the group order', () => {
    // When swapping a Body Weight exercise (Push-up), Body Weight group comes first
    const bwMarkup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises,
      action: 'swap',
      currentExerciseId: 'ex-pushup',
      onSelect: () => {}
    }));

    const bwIndex = bwMarkup.indexOf('aria-label="Body Weight exercises"');
    const fwIndex = bwMarkup.indexOf('aria-label="Free Weights exercises"');
    const machIndex = bwMarkup.indexOf('aria-label="Machine exercises"');

    expect(bwIndex).toBeLessThan(fwIndex);
    expect(bwIndex).toBeLessThan(machIndex);

    // When swapping a Machine exercise (Machine Chest Press), Machine group comes first
    const machMarkup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises,
      action: 'swap',
      currentExerciseId: 'ex-chest-press-machine',
      onSelect: () => {}
    }));

    const machIndex2 = machMarkup.indexOf('aria-label="Machine exercises"');
    const fwIndex2 = machMarkup.indexOf('aria-label="Free Weights exercises"');
    const bwIndex2 = machMarkup.indexOf('aria-label="Body Weight exercises"');

    expect(machIndex2).toBeLessThan(fwIndex2);
    expect(machIndex2).toBeLessThan(bwIndex2);
  });

  it('draws a relevancy boundary line and Show all exercises button when swapping in All muscles', () => {
    const markup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises,
      action: 'swap',
      currentExerciseId: 'ex-bench',
      onSelect: () => {}
    }));

    // Similar exercises shown
    expect(markup).toContain('Incline Dumbbell Press');
    expect(markup).toContain('Machine Chest Press');

    // Relevancy boundary divider with Show all exercises button
    expect(markup).toContain('picker-relevancy-boundary');
    expect(markup).toContain('picker-show-all-btn');
    expect(markup).toContain('Show all exercises');

    // By default, unrelated muscles (Quads/Back) are not shown before clicking Show all exercises
    expect(markup).not.toContain('Barbell Back Squat');
    expect(markup).not.toContain('Leg Press');
  });

  it('names each category once, in its group heading, in default library mode', () => {
    const libraryMarkup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises
    }));

    expect(libraryMarkup).toContain('aria-label="Free Weights exercises"');
    expect(libraryMarkup).toContain('aria-label="Machine exercises"');
    expect(libraryMarkup).toContain('aria-label="Body Weight exercises"');
    expect(libraryMarkup).not.toContain('pill pill-category');
  });

  it('prints equipment only when it says more than the category', () => {
    const markup = renderToStaticMarkup(createElement(ExerciseLibrary, { exercises: sampleExercises }));

    expect(markup).toContain('<span>Barbell</span>');
    expect(markup).toContain('<span>Cable</span>');
    // "Machine" under Machine and "Bodyweight" under Body Weight repeat their heading.
    expect(markup).not.toContain('<span>Machine</span>');
    expect(markup).not.toContain('<span>Bodyweight</span>');
  });

  it('finds Pull-Up however the search is spelled', () => {
    const exercises: Exercise[] = [
      ...sampleExercises,
      { id: 'ex-weighted-pullup', slug: 'weighted-pullup', name: 'Weighted Pull-Up', muscle: 'Back', equipment: 'Bodyweight', aliases: [], loadStepKg: 2.5, category: 'Body Weight' }
    ];
    // Static markup has no typing, so the default query is exercised through the pure matcher.
    const indexes = new Map(exercises.map(exercise => [exercise.id, buildExerciseSearchIndex(exercise)]));
    for (const query of ['pullup', 'pull up', 'pull-up', 'pullu']) {
      expect([...searchExerciseScores(indexes, query).keys()].sort(), query).toEqual(['ex-pullup', 'ex-weighted-pullup']);
    }
  });

  it('leaves the category to the group heading on picker cards', () => {
    const pickerMarkup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises,
      action: 'map',
      onSelect: () => {}
    }));

    expect(pickerMarkup).toContain('category-group-title');
    expect(pickerMarkup).not.toContain('pill pill-category');
  });

  it('renders minor source and category filter selects in both library and picker modes', () => {
    const libraryMarkup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises
    }));
    expect(libraryMarkup).toContain('aria-label="Filter exercise source"');
    expect(libraryMarkup).toContain('aria-label="Filter exercise category"');
    expect(libraryMarkup).toContain('exercise-minor-filters');

    const pickerMarkup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises,
      action: 'swap',
      currentExerciseId: 'ex-bench',
      onSelect: () => {}
    }));
    expect(pickerMarkup).toContain('aria-label="Filter exercise source"');
    expect(pickerMarkup).toContain('aria-label="Filter exercise category"');
    expect(pickerMarkup).toContain('exercise-minor-filters');
  });

  it('displays one primary muscle, one secondary muscle, and abstracts remaining muscles to an overflow tag', () => {
    const multiMuscleExercise: Exercise = {
      id: 'ex-bench-multi',
      slug: 'bench-multi',
      name: 'Bench Press Multi',
      muscle: 'Chest',
      secondaryMuscles: ['Triceps', 'Shoulders', 'Core'],
      equipment: 'Barbell',
      aliases: [],
      loadStepKg: 2.5,
      category: 'Free Weights'
    };

    const markup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: [multiMuscleExercise]
    }));

    // Primary muscle is displayed
    expect(markup).toContain('Chest');
    // First secondary muscle is displayed
    expect(markup).toContain('Triceps');
    // Remaining 2 secondary muscles are abstracted to +2 with title attribute
    expect(markup).toContain('+2');
    expect(markup).toContain('title="Shoulders, Core"');
    // The remaining muscles are only counted, never written out beside the first one.
    expect(markup).toMatch(/Chest<\/span>, Triceps <span title="Shoulders, Core">\+2<\/span>/);
  });
});

describe('defaultChartMetric and ExerciseProgressChart', () => {
  it('falls back to reps when sets were logged without weight so the progress chart does not default to Unavailable', async () => {
    const { defaultChartMetric } = await import('../lib/exerciseMetrics');
    const { ExerciseProgressChart } = await import('./ExerciseProgressChart');

    const repsOnlyPoints = [
      {
        date: '2026-10-06',
        sessionId: 'w-1',
        sessionName: 'Full Body 3',
        estimated1RmKg: null,
        loadKg: null,
        volumeKg: null,
        reps: 4,
        partial: true
      }
    ];

    expect(defaultChartMetric(repsOnlyPoints)).toBe('reps');

    const repsMarkup = renderToStaticMarkup(createElement(ExerciseProgressChart, {
      points: [{ key: 'w-1-2026-10-06', day: '2026-10-06', date: 'Oct 6, 2026', value: 4 }],
      label: 'Reps progress',
      format: value => value == null ? 'Unavailable' : `${value} reps`
    }));
    expect(repsMarkup).toContain('4 reps');
    expect(repsMarkup).not.toContain('Unavailable');
    expect(repsMarkup).not.toContain('role="slider"');

    const unavailableMetricMarkup = renderToStaticMarkup(createElement(ExerciseProgressChart, {
      points: [{ key: 'w-1-2026-10-06', day: '2026-10-06', date: 'Oct 6, 2026', value: null }],
      label: 'Estimated 1RM progress',
      format: value => value == null ? 'Unavailable' : `${value} kg`
    }));
    expect(unavailableMetricMarkup).not.toContain('No logged weights');
    expect(unavailableMetricMarkup).toContain('No values are available for this metric in this range.');
    expect(unavailableMetricMarkup).toContain('Oct 6, 2026');
    expect(unavailableMetricMarkup).not.toContain('role="slider"');
  });

  it('keeps workouts browsable when only one has an estimate, without plotting a lone dot', async () => {
    const { ExerciseProgressChart } = await import('./ExerciseProgressChart');
    const markup = renderToStaticMarkup(createElement(ExerciseProgressChart, {
      points: [
        { key: 'gap', day: '2026-11-11', date: 'Nov 11, 2026', value: null },
        { key: 'known', day: '2026-11-17', date: 'Nov 17, 2026', value: 84 }
      ],
      label: 'Estimated 1RM progress',
      format: value => `${value} kg`
    }));
    expect(markup).toContain('84 kg');
    expect(markup).toContain('Nov 17, 2026');
    expect(markup).toContain('aria-label="Previous workout"');
    expect(markup).not.toContain('role="slider"');
  });

  it('keeps every workout navigable when there is no room for its dot', async () => {
    const { ExerciseProgressChart } = await import('./ExerciseProgressChart');
    const markup = renderToStaticMarkup(createElement(ExerciseProgressChart, {
      points: Array.from({ length: 101 }, (_, i) => ({ key: String(i), day: new Date(Date.UTC(2025, 0, 1 + i * 7)).toISOString().slice(0, 10), date: String(i), value: i })),
      label: 'Load progress', format: String
    }));
    expect(markup).toContain('aria-valuemax="101"');
    expect(markup.match(/class="exercise-chart-dot/g)!.length).toBe(1);
  });

  it('labels the selected session separately from the chart range', async () => {
    const { ExerciseProgressChart } = await import('./ExerciseProgressChart');
    const markup = renderToStaticMarkup(createElement(ExerciseProgressChart, {
      points: [
        { key: 'before', day: '2026-11-07', date: 'Nov 7, 2026', value: 76 },
        { key: 'gap', day: '2026-11-11', date: 'Nov 11, 2026', value: null },
        { key: 'latest', day: '2026-11-17', date: 'Nov 17, 2026', value: 84 }
      ],
      label: 'Estimated 1RM progress',
      format: value => `${value} kg`
    }));
    expect(markup).toContain('Nov 17, 2026');
    expect(markup).toContain('aria-valuetext="Nov 17, 2026: 84 kg"');
    expect(markup).toMatch(/class="exercise-chart-line" d="M [^"]+ L [^"]+"/);
    expect(markup.match(/class="exercise-chart-dot/g)).toHaveLength(2);
    expect(markup).not.toContain('exercise-chart-gap');
  });
});

describe('ExerciseLibrary empty filters', () => {
  it('detects active search and filter criteria accurately', () => {
    expect(hasActiveExerciseFilters({ query: '', muscle: 'All muscles', source: 'all', category: 'all' })).toBe(false);
    expect(hasActiveExerciseFilters({ query: '   ', muscle: 'All muscles', source: 'all', category: 'all' })).toBe(false);
    expect(hasActiveExerciseFilters({ query: 'squat', muscle: 'All muscles', source: 'all', category: 'all' })).toBe(true);
    expect(hasActiveExerciseFilters({ query: '', muscle: 'Chest', source: 'all', category: 'all' })).toBe(true);
    expect(hasActiveExerciseFilters({ query: '', muscle: 'All muscles', source: 'custom', category: 'all' })).toBe(true);
    expect(hasActiveExerciseFilters({ query: '', muscle: 'All muscles', source: 'all', category: 'Machine' })).toBe(true);
  });

  it('does not show Clear filters when all exercises are excluded and no filters are active', () => {
    const markup = renderToStaticMarkup(createElement(ExerciseLibrary, {
      exercises: sampleExercises,
      exclude: sampleExercises.map(exercise => exercise.id),
      onSelect: () => {}
    }));
    expect(markup).toContain('No matching exercises.');
    expect(markup).not.toContain('Clear filters');
  });
});
