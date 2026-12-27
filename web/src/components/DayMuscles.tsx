import { formatSets } from '../lib/muscleBalance';
import { muscleShare, rankMuscles } from '../lib/dayOverview';
import type { PlannedMuscleSummary } from '../lib/programMuscles';
import { Button } from './ui/Button';
import { WorkoutFigure } from './WorkoutFigure';
import './DayMuscles.css';

/**
 * What a planned day trains, as the body it lands on beside its muscles by planned sets. Choosing a
 * muscle, in the list or on the body, lights it alone and lets the caller mark the exercises that
 * train it; choosing it again lets go.
 */
export function DayMuscles({ summary, selectedMuscle, onMuscleSelect }: {
  summary: PlannedMuscleSummary;
  selectedMuscle: string | null;
  onMuscleSelect: (muscle: string | null) => void;
}) {
  const { muscles, unattributedExercises } = summary;
  const { ranked, rest } = rankMuscles(muscles);
  const peak = muscles[0]?.sets ?? 0;
  const toggle = (muscle: string) => onMuscleSelect(muscle === selectedMuscle ? null : muscle);
  const choice = (muscle: string, sets: number) => ({
    'aria-label': `${muscle}, ${formatSets(sets)} planned ${sets === 1 ? 'set' : 'sets'}${muscle === selectedMuscle ? ', selected' : ''}`,
    'aria-pressed': muscle === selectedMuscle,
    onClick: () => toggle(muscle)
  });

  if (muscles.length === 0) return <p className="day-muscles-note" role="status">
    {unattributedExercises > 0
      ? 'No planned sets could be mapped to a muscle for this day.'
      : 'No working sets are planned for this day.'}
  </p>;

  return (
    <section className="day-muscles" aria-labelledby="day-muscles-heading">
      <h3 id="day-muscles-heading">Muscles worked</h3>
      <div className="day-muscles-map">
        <WorkoutFigure muscles={muscles} whole selected={selectedMuscle} onSelect={toggle} />
        <ul className="day-muscles-list" role="list" aria-label="Planned sets by muscle, most first">
          {ranked.map(({ muscle, sets }) => <li key={muscle}>
            <Button presentation="plain" className={`day-muscle-row${muscle === selectedMuscle ? ' is-selected' : ''}`} {...choice(muscle, sets)}>
              <strong className="day-muscle-name">{muscle}</strong>
              <span className="day-muscle-sets">{formatSets(sets)}</span>
              <span className="day-muscle-share"><span style={{ width: `${muscleShare(sets, peak)}%` }} /></span>
            </Button>
          </li>)}
        </ul>
      </div>
      {rest.length > 0 && <ul className="day-muscles-rest" role="list" aria-label="Also trained">
        {rest.map(({ muscle, sets }) => <li key={muscle}>
          <Button presentation="plain" className={`day-muscle-chip${muscle === selectedMuscle ? ' is-selected' : ''}`} {...choice(muscle, sets)}>
            {muscle}<span>{formatSets(sets)}</span>
          </Button>
        </li>)}
      </ul>}
      {unattributedExercises > 0 && <p className="day-muscles-note" role="status">
        Muscle data is unavailable for {unattributedExercises} {unattributedExercises === 1 ? 'exercise' : 'exercises'}.
      </p>}
    </section>
  );
}
