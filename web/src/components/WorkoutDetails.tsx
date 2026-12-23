import type { Session, Unit } from '../types';
import { showVolume, showWeight } from '../lib/training';
import { getProgressionSummary, type ProgressionSummary } from '../lib/progressionSummary';
import { FigureRow } from './ui/Figure';
import { Modal } from './ui/Modal';
import { WorkoutElapsed } from './WorkoutElapsed';
import './WorkoutDetails.css';

/// What the workout is based on and has lifted so far. It sits behind the workout's options menu
/// because none of it is needed between sets, and a row of figures cost the sets room to breathe.
/// Volume is only listed once something has been lifted, and an unknown load stays absent rather
/// than reading as zero.
export function hasWorkoutDetails(draft: Session): boolean {
  return draft.exercises.length > 0 || (draft.volumeKg ?? 0) > 0 || Boolean(draft.bodyWeight) || getProgressionSummary(draft) !== null;
}

/// Where the targets' view of the diet came from, in the words Settings uses for the connection.
const NUTRITION_SOURCE: Record<ProgressionSummary['nutritionStatus'], string> = {
  fresh: 'Using your current Nutrition goal.',
  cached: 'Using the Nutrition goal saved when this workout started.',
  stale: 'Your saved Nutrition goal was out of date, so it was not used.',
  unconfirmed: 'Nutrition could not confirm a goal, so none was used.',
  absent: 'No Nutrition goal was used.'
};

export function WorkoutDetailsModal({ draft, unit, onClose }: { draft: Session; unit: Unit; onClose: () => void }) {
  const liftedKg = draft.volumeKg ?? 0;
  const withBodyweightKg = draft.systemVolumeKg ?? null;
  const progression = getProgressionSummary(draft);
  const working = draft.exercises.flatMap(exercise => exercise.sets).filter(set => !set.warmup);
  const logged = working.filter(set => set.done).length;

  return <Modal title="Workout details" onClose={onClose}>
    <div className="modal-body workout-details">
      <FigureRow items={[
        { label: draft.pausedAt ? 'Time, paused' : 'Time', value: <WorkoutElapsed session={draft} finishedAt={null} /> },
        { label: `of ${working.length} ${working.length === 1 ? 'set' : 'sets'}`, value: String(logged) },
        ...(liftedKg > 0 ? [{ label: 'Lifted', value: showVolume(liftedKg, unit) }] : [])
      ]} />
      <dl className="workout-details-list">
        <div><dt>Workout</dt><dd>{draft.name}</dd></div>
        <div><dt>Exercises</dt><dd>{draft.exercises.length}</dd></div>
        {withBodyweightKg !== null && withBodyweightKg > liftedKg && <div>
          <dt>Lifted with bodyweight<small>Counts your own weight on bodyweight movements</small></dt><dd>{showVolume(withBodyweightKg, unit)}</dd>
        </div>}
        {draft.bodyWeight && <div>
          <dt>Bodyweight<small>Recorded when this workout started</small></dt><dd>{showWeight(draft.bodyWeight.referenceKg, unit)}</dd>
        </div>}
      </dl>
      {progression && <section className="workout-details-progression" aria-label="How targets were set">
        <h3>{progression.label}</h3>
        <p>{progression.reason}</p>
        <p>{NUTRITION_SOURCE[progression.nutritionStatus]}</p>
      </section>}
    </div>
  </Modal>;
}
