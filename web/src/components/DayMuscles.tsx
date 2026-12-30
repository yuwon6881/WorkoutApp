import { useId, type CSSProperties, type ReactNode } from 'react';
import { formatSets } from '../lib/muscleBalance';
import { muscleDepth, muscleShare, rankMuscles } from '../lib/dayOverview';
import type { PlannedMuscleSummary } from '../lib/programMuscles';
import { Button } from './ui/Button';
import { WorkoutFigure } from './WorkoutFigure';
import './DayMuscles.css';

/// A muscle's depth on the body, repeated by its line in the list, and its turn as the day fills in.
const markStyle = (sets: number, peak: number, rank: number) =>
  ({ '--muscle-shade': `${muscleDepth(sets, peak)}%`, '--rank': rank } as CSSProperties);

/**
 * What a day trains, as one picture: the day's size ([lead]) beside the body it lands on, over its
 * muscles by sets. A plan and a finished workout are both read this way. Choosing a muscle, in the list
 * or on the body, lights it alone and lets the caller mark the exercises that train it; choosing it
 * again lets go.
 */
export function DayMuscles({ lead, summary, logged = false, selectedMuscle, onMuscleSelect }: {
  /** The day's figures, which stand beside the body, or alone when no muscle is known. */
  lead?: ReactNode;
  summary: PlannedMuscleSummary;
  /** The sets were done, not planned. */
  logged?: boolean;
  selectedMuscle: string | null;
  onMuscleSelect: (muscle: string | null) => void;
}) {
  const headingId = useId();
  const { muscles, unattributedExercises } = summary;
  const kind = logged ? 'logged' : 'planned';
  const { ranked, rest } = rankMuscles(muscles);
  const peak = muscles[0]?.sets ?? 0;
  const toggle = (muscle: string) => onMuscleSelect(muscle === selectedMuscle ? null : muscle);
  const choice = (muscle: string, sets: number) => ({
    'aria-label': `${muscle}, ${formatSets(sets)} ${kind} ${sets === 1 ? 'set' : 'sets'}${muscle === selectedMuscle ? ', selected' : ''}`,
    'aria-pressed': muscle === selectedMuscle,
    onClick: () => toggle(muscle)
  });

  if (muscles.length === 0) return <>
    {lead}
    <p className="day-muscles-note" role="status">
      {unattributedExercises > 0
        ? `No ${kind} sets could be mapped to a muscle for this ${logged ? 'workout' : 'day'}.`
        : logged ? 'No working sets were logged.' : 'No working sets are planned for this day.'}
    </p>
  </>;

  return (
    <section className="day-muscles" aria-labelledby={headingId}>
      <div className="day-muscles-plan">
        {lead}
        <WorkoutFigure muscles={muscles} whole selected={selectedMuscle} onSelect={toggle} />
        <div className={`day-muscles-key${selectedMuscle ? ' has-selected' : ''}`}>
          <div className="day-muscles-heading">
            <h3 id={headingId}>Muscles worked</h3>
            <span aria-hidden="true">Sets</span>
          </div>
          <ul className="day-muscles-list" role="list" aria-label={`${logged ? 'Logged' : 'Planned'} sets by muscle, most first`}>
            {ranked.map(({ muscle, sets }, rank) => <li key={muscle}>
              <Button presentation="plain" className={`day-muscle-row${muscle === selectedMuscle ? ' is-selected' : ''}`}
                style={markStyle(sets, peak, rank)} {...choice(muscle, sets)}>
                <strong className="day-muscle-name">{muscle}</strong>
                <span className="day-muscle-sets">{formatSets(sets)}</span>
                <span className="day-muscle-share"><span style={{ width: `${muscleShare(sets, peak)}%` }} /></span>
              </Button>
            </li>)}
          </ul>
          {rest.length > 0 && <ul className="day-muscles-rest" role="list" aria-label="Also trained">
            {rest.map(({ muscle, sets }) => <li key={muscle}>
              <Button presentation="plain" className={`day-muscle-chip${muscle === selectedMuscle ? ' is-selected' : ''}`} {...choice(muscle, sets)}>
                {muscle}<span>{formatSets(sets)}</span>
              </Button>
            </li>)}
          </ul>}
        </div>
      </div>
      {unattributedExercises > 0 && <p className="day-muscles-note" role="status">
        Muscle data is unavailable for {unattributedExercises} {unattributedExercises === 1 ? 'exercise' : 'exercises'}.
      </p>}
    </section>
  );
}
