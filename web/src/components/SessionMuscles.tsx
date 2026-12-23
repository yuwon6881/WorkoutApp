import { formatSets } from '../lib/muscleBalance';
import type { PlannedMuscleSummary } from '../lib/programMuscles';
import { Skeleton } from './ui/Skeleton';
import { WorkoutFigure } from './WorkoutFigure';
import './SessionMuscles.css';

/// The busiest muscles get a row each; the rest follow in one line, so nothing a workout trained is
/// left out and a full-body day still fits beside its figure.
const RANKED = 5;

/**
 * The muscles one session trained, filled in on the body map beside a ranked list. Credits follow
 * the Muscles map: a logged working set counts in full for its primary muscle and half for each
 * secondary.
 */
export function SessionMuscles({ summary, loading }: { summary: PlannedMuscleSummary | null; loading: boolean }) {
  const muscles = summary?.muscles ?? [];
  // One muscle over the limit takes the line its "Also" would have taken.
  const ranked = muscles.slice(0, muscles.length <= RANKED + 1 ? muscles.length : RANKED);
  const rest = muscles.slice(ranked.length);
  const peak = muscles[0]?.sets ?? 0;

  return (
    <section className="session-section session-muscles" aria-labelledby="session-muscles-heading">
      <h3 id="session-muscles-heading">Muscles worked</h3>
      {loading ? (
        <div className="session-muscle-map" aria-busy="true" aria-label="Loading muscles worked">
          <div className="workout-figure" aria-hidden="true">
            <Skeleton className="session-figure-skeleton" /><Skeleton className="session-figure-skeleton" />
          </div>
          <div className="session-muscle-list" aria-hidden="true">
            {[72, 58, 64, 46, 52].map(width => <div className="session-muscle-row" key={width}><Skeleton className="session-muscle-skeleton" style={{ width: `${width}%` }} /></div>)}
          </div>
        </div>
      ) : muscles.length > 0 ? (
        <div className="session-muscle-map">
          <WorkoutFigure muscles={muscles} />
          <ul className="session-muscle-list" role="list" aria-label="Muscles worked, busiest first">
            {ranked.map(({ muscle, sets }) => (
              <li className="session-muscle-row" key={muscle}>
                <span className="session-muscle-name">{muscle}</span>
                <span className="session-muscle-sets"><strong>{formatSets(sets)}</strong> {sets === 1 ? 'set' : 'sets'}</span>
                <span className="session-muscle-share" aria-hidden="true"><span style={{ width: `${peak > 0 ? Math.max(4, Math.round(sets / peak * 100)) : 0}%` }} /></span>
              </li>
            ))}
            {rest.length > 0 && <li className="session-muscle-rest">
              Also {rest.map(({ muscle, sets }) => `${muscle} ${formatSets(sets)}`).join(' · ')}
            </li>}
          </ul>
        </div>
      ) : (
        <p className="session-section-note">No logged set could be matched to a muscle.</p>
      )}

      {!loading && summary && summary.unattributedExercises > 0 && muscles.length > 0 && (
        <p className="session-section-note">
          Muscle data is unavailable for {summary.unattributedExercises} {summary.unattributedExercises === 1 ? 'exercise' : 'exercises'}.
        </p>
      )}
    </section>
  );
}
