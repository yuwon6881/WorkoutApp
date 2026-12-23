import { ChevronRight, Link2 } from 'lucide-react';
import type { Ref } from 'react';
import type { Session, SessionExercise } from '../types';
import { getSupersetGroup, getSupersetPartners, pairExercises, unlinkExercise } from '../lib/supersets';
import { lineThumbMuscle } from '../lib/muscleThumbTarget';
import { Button } from './ui/Button';
import { SupersetModal } from './SupersetModal';

export function WorkoutSupersetControl({ exercise, exercises, onOpen, ref }: {
  exercise: SessionExercise;
  exercises: SessionExercise[];
  onOpen: () => void;
  ref: Ref<HTMLButtonElement>;
}) {
  const group = getSupersetGroup(exercise.sequenceGroup);
  const partners = getSupersetPartners(exercise.id, exercises);
  const groupSuffix = group ? ` ${group}` : '';
  const description = partners.length ? `With ${partners.map(partner => partner.name).join(', ')}` : 'Pair with another exercise';
  return <Button ref={ref} className="workout-superset-control" variant="tertiary" aria-haspopup="dialog"
    aria-label={`Edit superset${groupSuffix}. ${description}`} onClick={onOpen}>
    <span className="workout-superset-icon" aria-hidden="true"><Link2 size={17} /></span>
    <span className="workout-superset-copy">
      <strong>Superset{groupSuffix}</strong>
      <span>{description}</span>
    </span>
    <ChevronRight size={17} aria-hidden="true" />
  </Button>;
}

/// Pairing stays editable mid-workout: the same partner picker as the builder, saved through the
/// session's ordinary change path (which, like any exercise-list edit, needs a connection).
export function WorkoutSupersetDialog({
  exercise,
  draft,
  change,
  onClose
}: {
  exercise: SessionExercise;
  draft: Session;
  change: (next: Session) => void;
  onClose: () => void;
}) {
  return (
    <SupersetModal
      open
      onClose={onClose}
      currentExerciseId={exercise.id}
      currentExerciseName={exercise.name}
      currentSequenceGroup={exercise.sequenceGroup}
      candidates={draft.exercises.map(candidate => ({
        id: candidate.id, name: candidate.name, sequenceGroup: candidate.sequenceGroup,
        muscle: lineThumbMuscle(candidate.name, undefined)
      }))}
      onPair={partnerId => change({ ...draft, exercises: pairExercises(draft.exercises, exercise.id, partnerId) })}
      onUnlink={() => change({ ...draft, exercises: unlinkExercise(draft.exercises, exercise.id) })}
    />
  );
}
