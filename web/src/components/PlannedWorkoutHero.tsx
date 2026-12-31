import type { ReactNode } from 'react';
import { Play } from 'lucide-react';
import { Button } from './ui/Button';
import { UpdatingLine } from './ui/UpdatingLine';
import { HeroTitle } from './HeroTitle';
import { WorkoutFigure } from './WorkoutFigure';

type HeroMuscle = { muscle: string; sets: number };

/** The names of the muscles a workout trains, in the words the figure beside them only draws. */
export function HeroMuscleNames({ muscles }: { muscles: HeroMuscle[] }) {
  if (muscles.length === 0) return null;
  return (
    <p className="hero-muscles" title={muscles.map(entry => `${entry.muscle} (${entry.sets} planned sets)`).join(', ')}>
      <span className="sr-only">Target muscles: </span>{muscles.map(entry => entry.muscle).join(', ')}
    </p>
  );
}

/**
 * Overview's next workout: its name set large, what it trains, its exercises with today's loads, and
 * one labelled way in. The whole card answers a tap as that button does (the button's hit area covers
 * it, NextWorkoutHero.css), so there is a single control rather than a card and a button.
 */
export function PlannedWorkoutHero({ name, eyebrow, counts, muscles, plan, onStart }: {
  name: string;
  eyebrow: ReactNode;
  counts: ReactNode;
  muscles: HeroMuscle[];
  plan: ReactNode;
  onStart: () => void;
}) {
  return (
    <section className="panel next-workout-hero is-planned" aria-label="Next planned workout">
      <UpdatingLine />
      <div className="hero-layout">
        <div className="hero-head">
          <div className="hero-eyebrow">{eyebrow}</div>
          <HeroTitle name={name} />
          <div className="hero-factual-counts">{counts}</div>
          <HeroMuscleNames muscles={muscles} />
        </div>
        <WorkoutFigure muscles={muscles} />
        {plan}
        <Button variant="primary" className="hero-action-btn hero-start" aria-label={`Start workout, ${name}`} onClick={onStart}>
          <Play size={13} fill="currentColor" className="icon-disc" aria-hidden="true" />Start workout
        </Button>
      </div>
    </section>
  );
}
