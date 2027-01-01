import { describe, expect, it } from 'vitest';
import { buildExerciseSearchIndex, searchExerciseScores, searchLibrary } from './exerciseSearch';

const catalog = [
  { id: 'pullup', name: 'Pull-Up', aliases: ['Pullup'], equipment: 'Bodyweight', muscle: 'Back', secondaryMuscles: ['Biceps'] },
  { id: 'wide', name: 'Wide-Grip Pull-Up', aliases: [], equipment: 'Bodyweight', muscle: 'Back' },
  { id: 'two-grip', name: '2-Grip Pull-up', aliases: [], equipment: 'Bodyweight', muscle: 'Back' },
  { id: 'assisted', name: 'Assisted Pull-Up', aliases: [], equipment: 'Machine', muscle: 'Back' },
  { id: 'neutral', name: 'Neutral-Grip Pullup', aliases: [], equipment: 'Bodyweight', muscle: 'Back' },
  { id: 'upright', name: 'Cable Upright Row', aliases: [], equipment: 'Cable', muscle: 'Shoulders' },
  { id: 'supported', name: 'Chest-Supported Row', aliases: [], equipment: 'Machine', muscle: 'Back' },
  { id: 'chinup', name: 'Chin-Up', aliases: [], equipment: 'Bodyweight', muscle: 'Back' },
  { id: 'unicode', name: 'Curl Ü 日本', aliases: [], equipment: 'Cable', muscle: 'Biceps' },
  { id: 'pulldown', name: 'Lat Pulldown', aliases: [], equipment: 'Cable', muscle: 'Back' },
  { id: 'bench', name: 'Barbell Bench Press', aliases: [], equipment: 'Barbell', muscle: 'Chest', secondaryMuscles: ['Triceps'] },
  { id: 'dumbbell-press', name: 'Dumbbell Shoulder Press', aliases: [], equipment: 'Dumbbell', muscle: 'Shoulders' },
  { id: 'calf-raise', name: 'Standing Calf Raise', aliases: [], equipment: 'Machine', muscle: 'Calves' },
  { id: 'fly', name: 'Cable Fly', aliases: [], equipment: 'Cable', muscle: 'Chest' }
];

const indexes = new Map(catalog.map(exercise => [exercise.id, buildExerciseSearchIndex(exercise)]));
const ids = (query: string) => [...searchExerciseScores(indexes, query)].map(([id]) => id).sort();

describe('exercise search', () => {
  const pullUps = ['assisted', 'neutral', 'pullup', 'two-grip', 'wide'];

  it('finds every pull-up however the query spaces or hyphenates it', () => {
    for (const query of ['pullup', 'pull-up', 'pull up', 'Pull Up', 'pullups', 'pull-ups', 'pullu', 'pull u']) {
      expect(ids(query), query).toEqual(pullUps);
      expect(searchExerciseScores(indexes, query).get('pullup')).toBe(0);
    }
  });

  it('matches Unicode names without treating unknown or punctuation-only input as empty', () => {
    expect(ids('日本')).toEqual(['unicode']);
    expect(ids('한국')).toEqual([]);
    expect(ids('!!')).toEqual([]);
    expect(ids('<b>x</b>')).toEqual([]);
    expect(ids('chin up')).toEqual(['chinup']);
  });

  it('matches a run-together name only from its start', () => {
    // "pull up" is joined to "pullup" for matching, but "lup" must not be found inside that join.
    expect(ids('lup')).not.toContain('two-grip');
    expect(ids('lup')).not.toContain('wide');
  });

  it('does not match a pulldown when the query names a pull-up', () => {
    expect(ids('pullup')).not.toContain('pulldown');
  });

  it('matches words in any order and across fields', () => {
    expect(ids('press bench')).toEqual(['bench']);
    expect(ids('chest barbell')).toEqual(['bench']);
    expect(ids('triceps')).toEqual(['bench']);
  });

  it('ranks a name hit ahead of an equipment or muscle hit', () => {
    const scores = searchExerciseScores(indexes, 'back');
    expect(scores.get('pullup')).toBeGreaterThan(0);
    const press = searchExerciseScores(indexes, 'press');
    expect(press.get('bench')).toBeLessThanOrEqual(press.get('dumbbell-press')!);
  });

  it('forgives a single typo only when nothing matches exactly', () => {
    expect(ids('dumbell')).toEqual(['dumbbell-press']);
    expect(ids('barbel')).toEqual(['bench']);
    expect(ids('bench pres')).toEqual(['bench']);
    expect(ids('zzzzz')).toEqual([]);
  });

  it('reads -es, -ies and -ves plurals and finds a singular inside a plural name', () => {
    expect(ids('presses')).toEqual(['bench', 'dumbbell-press']);
    expect(ids('benches')).toEqual(['bench']);
    expect(ids('flies')).toEqual(['fly']);
    // A muscle written as a plural is found by its singular, and the other way round.
    expect(ids('calf')).toEqual(['calf-raise']);
    expect(ids('calves')).toEqual(['calf-raise']);
  });

  it('treats an empty query as matching everything', () => {
    expect(ids('')).toHaveLength(catalog.length);
    expect(ids('   ')).toHaveLength(catalog.length);
  });
});

describe('searching the library', () => {
  it('lists everything until something is typed, and then scores as the index does', () => {
    expect([...searchLibrary(catalog, '  ')]).toEqual(catalog.map(exercise => [exercise.id, 0]));
    for (const query of ['press', 'pull up', 'nothing like it'])
      expect([...searchLibrary(catalog, query)], query).toEqual([...searchExerciseScores(indexes, query)]);
  });
});
