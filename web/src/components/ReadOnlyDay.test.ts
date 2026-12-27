import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftExercise, DraftSet, DraftWorkout, Exercise } from '../types';
import { ReadOnlyDay } from './ReadOnlyDay';

const set = (over: Partial<DraftSet> = {}): DraftSet => ({
  repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 120, tempo: null, loadText: null, notes: null,
  repsSource: 'user', rpeSource: 'user', restSource: 'user', repsText: null, restText: null, rir: null, warmup: false, sourcePage: null, ...over
} as DraftSet);
const exercise = (lineId: string, sourceName: string, over: Partial<DraftExercise> = {}): DraftExercise =>
  ({ lineId, sourceName, exerciseId: null, notes: null, sequenceGroup: '', substitutions: [], sets: [set(), set(), set()], ...over });
const day = (over: Partial<DraftWorkout> = {}): DraftWorkout => ({
  lineId: 'day', week: 3, name: 'Push', focus: 'Chest', notes: null, block: 'Block 1', phase: 'Hypertrophy', phaseWeek: 3, isRestDay: false,
  exercises: [exercise('bench', 'Bench press'), exercise('curl', 'Leg curl')], ...over
});
const render = (value: DraftWorkout, props: Partial<Parameters<typeof ReadOnlyDay>[0]> = {}) =>
  renderToStaticMarkup(createElement(ReadOnlyDay, { day: value, exercises: [] as Exercise[], selectedMuscle: null, onMuscleSelect: () => {}, ...props }));

describe('ReadOnlyDay', () => {
  it('leads with where the day stands, its figures and its note', () => {
    const html = render(day({ notes: 'Keep two reps in hand.' }));
    expect(html).toContain('<p class="day-context">Week 3 · Hypertrophy · Chest</p>');
    expect(html).toContain('<dt>Working sets</dt><dd><span class="figure">6</span></dd>');
    expect(html).toContain('<p class="day-note">Keep two reps in hand.</p>');
  });

  it('lists the muscles as choices and says which one is chosen', () => {
    const html = render(day(), { selectedMuscle: 'Hamstrings' });
    expect(html).toContain('aria-label="Hamstrings, 3 planned sets, selected" aria-pressed="true"');
    expect(html).toContain('1 of 2 trains Hamstrings');
    expect(html.match(/exercise-dimmed/g)).toHaveLength(1);
  });

  it('leaves the body out until the exercise library is here', () => {
    expect(render(day(), { showMuscles: false })).not.toContain('day-muscles');
  });

  it('numbers the exercises, and a pair by its place in the superset', () => {
    const html = render(day({ exercises: [
      exercise('a', 'Bench press'),
      exercise('b', 'Dumbbell curl', { sequenceGroup: 'A1' }), exercise('c', 'Triceps pushdown', { sequenceGroup: 'A2' }),
      exercise('d', 'Leg curl')
    ] }));
    expect([...html.matchAll(/readonly-exercise-place" aria-hidden="true">([^<]+)</g)].map(match => match[1])).toEqual(['1', 'A1', 'A2', '4']);
  });

  it('draws a mark for each set, one bar for a long run, and keeps a warm-up apart', () => {
    const html = render(day({ exercises: [exercise('a', 'Bench press', { sets: [
      set({ warmup: true }), set(), set(), set(), ...Array.from({ length: 10 }, () => set({ repMin: 3, repMax: 3 }))
    ] })] }), { setLoads: new Map([['a', ['40 kg', '72.5 kg', '72.5 kg', '72.5 kg']]]) });
    const lines = html.split('<li class="is-warmup">')[1].split('</ul>')[0];
    expect(lines.match(/<i><\/i>/g)).toHaveLength(1 + 3 + 1);
    expect(lines).toContain('readonly-set-marks is-many');
    expect(lines).toContain('<span class="sr-only">at </span>72.5 <small>kg</small>');
  });

  it('says a day without exercises has none', () => {
    expect(render(day({ exercises: [] }))).toContain('No exercises are scheduled for this day.');
  });
});
