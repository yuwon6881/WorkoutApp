import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DraftExercise, DraftSet, DraftWorkout, Exercise } from '../types';
import { getPlannedMuscleCredits } from '../lib/programMuscles';
import { DayMuscles } from './DayMuscles';
import { ProgramMusclePreview } from './ProgramMusclePreview';
import { ReadOnlyDay } from './ReadOnlyDay';
import { WorkoutFigure } from './WorkoutFigure';

const set = { repMin: 8, repMax: 10, targetRpe: 8, restSeconds: 120, tempo: null, loadText: null, notes: null, warmup: false } as unknown as DraftSet;
const exercise = (lineId: string, sourceName: string, sets = 3): DraftExercise =>
  ({ lineId, sourceName, exerciseId: null, notes: null, sequenceGroup: '', substitutions: [], sets: Array.from({ length: sets }, () => set) });
const day: DraftWorkout = {
  lineId: 'day', week: 1, name: 'Full body', focus: null, notes: null, block: null, phase: null, phaseWeek: 1, isRestDay: false,
  exercises: [
    exercise('bench', 'Bench press'), exercise('raise', 'Lateral raise'), exercise('press', 'Shoulder press'),
    exercise('squat', 'Back squat'), exercise('curl', 'Leg curl', 1)
  ]
};
const catalog = [{ id: 'raise', slug: 'raise', name: 'Lateral raise', muscle: 'Shoulders', secondaryMuscles: [], equipment: 'Dumbbell', aliases: [], loadStepKg: 1 }] as unknown as Exercise[];
day.exercises[1].exerciseId = 'raise';
const summary = getPlannedMuscleCredits(day.exercises, catalog);

type Props = { onClick?: () => void; children?: ReactNode; 'aria-label'?: string };
/** Every element in what a component returned, so its press handlers can run without a browser. */
function elements(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  return isValidElement<Props>(node) ? [node, ...elements(node.props.children)] : [];
}

type Place = 'list' | 'body' | 'editor';
/** What is chosen once the muscle is pressed there. */
function press(place: Place, muscle: string, chosen: string | null): string | null {
  let next = chosen;
  const props = { summary, selectedMuscle: chosen, onMuscleSelect: (value: string | null) => { next = value; } };
  const Press = () => {
    const parts = elements(place === 'editor' ? ProgramMusclePreview(props) : DayMuscles(props));
    const figure = parts.find(element => element.type === WorkoutFigure);
    const target = place === 'body'
      ? elements(WorkoutFigure(figure!.props as unknown as Parameters<typeof WorkoutFigure>[0])).find(element => element.key === muscle)
      : parts.find(element => element.props['aria-label']?.startsWith(`${muscle},`));
    target!.props.onClick!();
    return null;
  };
  renderToStaticMarkup(createElement(Press));
  return next;
}

/** The day's exercises that stay lit, by name, and what the heading says about them. */
function lit(selectedMuscle: string | null) {
  const html = renderToStaticMarkup(createElement(ReadOnlyDay, { day, exercises: catalog, selectedMuscle, onMuscleSelect: () => {} }));
  const rows = html.split('<div class="readonly-exercise ').slice(1);
  return {
    names: day.exercises.filter((_, index) => !rows[index].startsWith('exercise-dimmed')).map(item => item.sourceName),
    says: html.match(/day-exercises-note" role="status">([^<]*)</)![1]
  };
}

describe('the day at a glance', () => {
  const render = (exercises: DraftExercise[]) => renderToStaticMarkup(createElement(ReadOnlyDay, {
    day: { ...day, exercises }, exercises: catalog, selectedMuscle: null, onMuscleSelect: () => {}, summaryFooter: createElement('div', { className: 'gym-row' }, 'Home gym')
  }));
  const order = (html: string, ...parts: string[]) => parts.map(part => html.indexOf(part));

  it('stands the figures beside the body, with the gym after both and before the exercises', () => {
    const html = render(day.exercises);
    const places = order(html, 'class="day-muscles-plan"', 'workout-preview-summary', 'class="workout-figure', 'class="day-muscles-key"', 'class="gym-row"', 'readonly-day-exercises');
    expect(places.every(place => place >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((left, right) => left - right));
  });

  it('keeps the figures when no exercise can be mapped to a muscle', () => {
    const html = render([exercise('x', 'Unfamiliar movement')]);
    expect(html).toContain('workout-preview-summary');
    expect(html).toContain('No planned sets could be mapped to a muscle');
    expect(html).not.toContain('class="day-muscles-plan"');
  });
});

describe('pressing a muscle', () => {
  const all = day.exercises.map(item => item.sourceName);

  it.each<Place>(['list', 'body', 'editor'])('chooses it from the %s, moves to another, and lets go when pressed again', place => {
    expect(press(place, 'Shoulders', null)).toBe('Shoulders');
    expect(press(place, 'Hamstrings', 'Shoulders')).toBe('Hamstrings');
    expect(press(place, 'Shoulders', 'Shoulders')).toBeNull();
  });

  it('keeps every exercise that trains it lit and steps the others back', () => {
    expect(lit(press('list', 'Shoulders', null))).toEqual({ names: ['Bench press', 'Lateral raise', 'Shoulder press'], says: '3 of 5 train Shoulders' });
    expect(lit(press('body', 'Glutes', 'Shoulders'))).toEqual({ names: ['Back squat'], says: '1 of 5 trains Glutes' });
  });

  it('lights them all again when it is let go', () => {
    expect(lit(press('list', 'Shoulders', 'Shoulders'))).toEqual({ names: all, says: '' });
  });
});
