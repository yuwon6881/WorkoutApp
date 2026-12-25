import { useMemo } from 'react';
import type { DraftExercise, DraftWorkout, Exercise } from '../types';
import { exerciseCredits, getPlannedMuscleCredits } from '../lib/programMuscles';
import { draftExerciseName } from '../lib/draftExerciseSwap';
import { lineThumbMuscle } from '../lib/muscleThumbTarget';
import { getSupersetGroup } from '../lib/supersets';
import { plannedRestSeconds, summarizeSets } from '../lib/setSummary';
import { exerciseRestLabel, formatRest } from '../lib/training';
import { draftRestRange } from '../lib/restRange';
import { useTrackRir } from '../lib/trackRir';
import { DayExercises } from './DayExercises';
import { ProgramMusclePreview } from './ProgramMusclePreview';
import { SupersetGroupHeader } from './SupersetTag';
import { SetNoteList } from './SetNoteList';
import { GymAvailabilityBadge } from './GymAvailabilityBadge';
import { MuscleThumb } from './MuscleThumb';
import './SetPrescriptionGrid.css';
import './ReadOnlyDay.css';

/// A library day shown as the program prints it. Nothing here is editable: a program only
/// becomes editable once it is moved into the active slot.
export function ReadOnlyDay({ day, exercises, selectedMuscle, onMuscleSelect, lastLabels, setLoads, defaultRestSeconds, showMuscles = true, showSetTotal = true }: {
  day: DraftWorkout;
  /** "Last: …" lines by library exercise id, for a preview of what is about to be lifted. */
  lastLabels?: ReadonlyMap<string, string>;
  /** Pre-filled load labels by line id then set position, when the server has worked them out. */
  setLoads?: ReadonlyMap<string, readonly (string | null | undefined)[]>;
  defaultRestSeconds?: number;
  exercises: Exercise[];
  selectedMuscle: string | null;
  onMuscleSelect: (muscle: string | null) => void;
  showMuscles?: boolean;
  /** Off where the sheet already leads with the day's set total. */
  showSetTotal?: boolean;
}) {
  const trackRir = useTrackRir();
  const muscleSummary = useMemo(() => getPlannedMuscleCredits(day.exercises, exercises), [day.exercises, exercises]);
  const catalogById = useMemo(() => new Map(exercises.map(e => [e.id, e])), [exercises]);
  const catalogByName = useMemo(() => new Map(exercises.map(e => [e.name.toLowerCase().trim(), e])), [exercises]);
  const dimSet = useMemo(() => {
    if (!selectedMuscle) return null;
    const dimmed = new Set<string>();
    for (const ex of day.exercises) {
      const catalogExercise = ex.exerciseId ? catalogById.get(ex.exerciseId) : catalogByName.get(ex.sourceName.toLowerCase().trim());
      const credits = exerciseCredits(ex.sourceName, catalogExercise);
      if (!credits.has(selectedMuscle)) dimmed.add(ex.lineId);
    }
    return dimmed;
  }, [selectedMuscle, day.exercises, catalogById, catalogByName]);

  const groups = useMemo(() => {
    const result: DraftExercise[][] = [];
    for (const exercise of day.exercises) {
      const group = getSupersetGroup(exercise.sequenceGroup);
      const previous = result.at(-1);
      if (group && previous && getSupersetGroup(previous[0].sequenceGroup) === group) previous.push(exercise);
      else result.push([exercise]);
    }
    return result;
  }, [day.exercises]);

  if (!day.exercises.length) return <p className="muted">No exercises are scheduled for this day.</p>;

  return <>
    {showMuscles && <div className="draft-day-muscles">
      <ProgramMusclePreview summary={muscleSummary} selectedMuscle={selectedMuscle} onMuscleSelect={onMuscleSelect} />
    </div>}
    <DayExercises exercises={day.exercises} selectedMuscle={selectedMuscle} dimmed={dimSet} showTotal={showSetTotal}>
      <ol className="readonly-day-exercises">
        {groups.map(group => <li key={group[0].lineId} className={group.length > 1 ? 'superset-block' : undefined}>
          {group.length > 1 && <SupersetGroupHeader sequenceGroup={group[0].sequenceGroup} count={group.length} />}
          {group.map(exercise => {
            const catalogExercise = exercise.exerciseId ? catalogById.get(exercise.exerciseId) : catalogByName.get(exercise.sourceName.toLowerCase().trim());
            const resolvedExerciseId = exercise.exerciseId ?? catalogExercise?.id;
            return (
              <ReadOnlyExercise
                key={exercise.lineId}
                exercise={exercise}
                name={draftExerciseName(exercise, exercises)}
                muscle={lineThumbMuscle(draftExerciseName(exercise, exercises), catalogExercise)}
                trackRir={trackRir}
                dimmed={dimSet ? dimSet.has(exercise.lineId) : false}
                last={resolvedExerciseId ? lastLabels?.get(resolvedExerciseId) : undefined}
                loads={setLoads?.get(exercise.lineId)}
                timed={catalogExercise?.trackingMode === 'duration'}
                resolvedExerciseId={resolvedExerciseId}
                defaultRestSeconds={defaultRestSeconds}
              />
            );
          })}
        </li>)}
      </ol>
    </DayExercises>
  </>;
}

function ReadOnlyExercise({ exercise, name, muscle, trackRir, dimmed, last, loads, resolvedExerciseId, timed, defaultRestSeconds }: {
  exercise: DraftExercise;
  name: string;
  muscle: string | null;
  trackRir: boolean;
  dimmed: boolean;
  last?: string;
  loads?: readonly (string | null | undefined)[];
  resolvedExerciseId?: string | null;
  timed: boolean;
  defaultRestSeconds?: number;
}) {
  const lines = summarizeSets(exercise.sets, trackRir, loads, timed);
  const rest = plannedRestSeconds(exercise);
  // A printed range reads as the range; the workout starts at its average and the menu offers Minimal or Maximal.
  const range = draftRestRange(exercise);
  let restLabel = 'Uses default rest';
  if (range) restLabel = `Rest ${formatRest(range.minSeconds)}–${formatRest(range.maxSeconds)}`;
  else if (rest != null) restLabel = exerciseRestLabel(rest);
  else if (defaultRestSeconds !== undefined) restLabel = `${exerciseRestLabel(defaultRestSeconds)} (default)`;
  return <div className={`readonly-exercise ${dimmed ? 'exercise-dimmed' : ''}`}>
    <MuscleThumb muscle={muscle ?? ''} shade={1} aspect={1} className="readonly-exercise-thumb" />
    <div className="readonly-exercise-head">
      <strong className="readonly-exercise-name">{name}</strong>
      <span className="readonly-exercise-rest">{restLabel}</span>
      {last && <span className="readonly-exercise-last">{last}</span>}
      <GymAvailabilityBadge exerciseId={resolvedExerciseId ?? exercise.exerciseId} />
    </div>
    {lines.length > 0 && <ul className="readonly-exercise-sets">
      {lines.map((line, index) => {
        // A warm-up the program gives no reps for is only that; a dash beside it says nothing more.
        const bareWarmup = line.warmup && line.target === '—';
        return <li key={index}>
          <span className="readonly-set-count">{line.count} ×</span>
          {!bareWarmup && <span className="readonly-set-target">{line.target}</span>}
          {line.load && <span className="readonly-set-load"><span className="sr-only">at </span>{line.load}</span>}
          {line.warmup && <span className={`readonly-warmup-label${bareWarmup ? ' is-alone' : ''}`}>Warm-up</span>}
        </li>;
      })}
    </ul>}
    <SetNoteList sets={exercise.sets} />
    {exercise.notes && <p className="readonly-exercise-note">{exercise.notes}</p>}
  </div>;
}
