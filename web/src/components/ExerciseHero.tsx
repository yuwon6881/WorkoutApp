import { useRef } from 'react';
import type { Exercise } from '../types';
import { getExerciseCategory, informativeEquipment } from '../lib/exerciseCategory';
import { loadAdjustable } from '../lib/exerciseLoads';
import { exerciseMuscles } from '../lib/programMuscles';
import { FIGURES } from './bodyMapPaths';
import { useBandBesideScrollbar } from './ui/useBandBesideScrollbar';
import { WorkoutFigure } from './WorkoutFigure';
import './ExerciseHero.css';

const EVERY_MUSCLE = [...new Set([...Object.keys(FIGURES.front.regions), ...Object.keys(FIGURES.back.regions)])];

/**
 * What an exercise works and what it takes, under its name on every tab of its page: the body with the
 * main muscle at full depth and the assisting ones lighter, the same names beside it each led by its own
 * shade, then its equipment and category.
 */
export function ExerciseHero({ exercise }: { exercise: Exercise }) {
  const band = useRef<HTMLElement>(null);
  useBandBesideScrollbar(band);
  const { main, assisting, whole } = exerciseMuscles(exercise);
  // A muscle counted at nothing takes the figure's lightest shade, which is what assisting looks like.
  const lit = whole ? EVERY_MUSCLE.map(muscle => ({ muscle, sets: 0 }))
    : [...main.map(muscle => ({ muscle, sets: 1 })), ...assisting.map(muscle => ({ muscle, sets: 0 }))];
  const facts = [
    informativeEquipment(exercise),
    loadAdjustable(exercise) && exercise.weightBasis === 'per_side' ? 'Per side' : null,
    getExerciseCategory(exercise),
    exercise.isCustom ? exercise.archived ? 'Deleted custom exercise' : 'Custom' : null
  ].filter(fact => fact !== null);

  return (
    <section ref={band} className={`exercise-hero${whole ? ' is-whole' : ''}`} aria-label="Muscles worked">
      <WorkoutFigure muscles={lit} whole={whole} />
      <dl className="exercise-hero-muscles">
        <div className="exercise-hero-main">
          <dt>{whole ? 'Works' : main.length > 1 ? 'Main muscles' : 'Main muscle'}</dt>
          {main.map(muscle => <dd key={muscle}>{muscle}</dd>)}
        </div>
        {assisting.length > 0 && <div className="exercise-hero-assisting">
          <dt>Also works</dt>
          {assisting.map(muscle => <dd key={muscle}>{muscle}</dd>)}
        </div>}
      </dl>
      <ul className="exercise-hero-facts" role="list" aria-label="Equipment and category">
        {facts.map(fact => <li key={fact}>{fact}</li>)}
      </ul>
    </section>
  );
}
