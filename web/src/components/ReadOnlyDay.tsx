import { useMemo, type ReactNode } from 'react';
import { Timer } from 'lucide-react';
import type { DraftExercise, DraftWorkout, Exercise } from '../types';
import { exercisesNotTraining, getPlannedMuscleCredits } from '../lib/programMuscles';
import { dayContext } from '../lib/dayOverview';
import { useDefaultRest } from '../lib/defaultRest';
import { draftExerciseName } from '../lib/draftExerciseSwap';
import { lineThumbMuscle } from '../lib/muscleThumbTarget';
import { getSupersetGroup } from '../lib/supersets';
import { plannedRestSeconds, summarizeSets } from '../lib/setSummary';
import { exerciseRestLabel, formatRest } from '../lib/training';
import { draftRestRange } from '../lib/restRange';
import { useTrackRir } from '../lib/trackRir';
import { estimateWorkoutMinutes } from '../lib/workoutEstimate';
import { DayExercises } from './DayExercises';
import { DayMuscles } from './DayMuscles';
import { SetLines } from './SetLines';
import { SupersetGroupHeader } from './SupersetTag';
import { SetNoteList } from './SetNoteList';
import { GymAvailabilityBadge } from './GymAvailabilityBadge';
import { MuscleThumb } from './MuscleThumb';
import { WorkoutPreviewSummary } from './WorkoutPreviewSummary';
import './SetPrescriptionGrid.css';
import './ReadOnlyDay.css';

/// A workout day as its program prints it: where it stands in the plan, its size beside the body it
/// lands on, then its exercises in the order they are done. Nothing here is editable: a program only
/// becomes editable once it is moved into the active slot.
export function ReadOnlyDay({ day, exercises, selectedMuscle, onMuscleSelect, lastLabels, setLoads, showMuscles = true, summaryFooter, notice }: {
  day: DraftWorkout;
  /** "Last: …" lines by library exercise id, for a preview of what is about to be lifted. */
  lastLabels?: ReadonlyMap<string, string>;
  /** Pre-filled load labels by line id then set position, when the server has worked them out. */
  setLoads?: ReadonlyMap<string, readonly (string | null | undefined)[]>;
  exercises: Exercise[];
  selectedMuscle: string | null;
  onMuscleSelect: (muscle: string | null) => void;
  /** Off until the exercise library that says what each lift trains is on the device. */
  showMuscles?: boolean;
  /** A row between the day at a glance and its exercises, such as the gym it is planned for. */
  summaryFooter?: ReactNode;
  /** What to know about the whole day before its exercises. */
  notice?: ReactNode;
}) {
  const trackRir = useTrackRir();
  const defaultRestSeconds = useDefaultRest();
  const muscleSummary = useMemo(() => getPlannedMuscleCredits(day.exercises, exercises), [day.exercises, exercises]);
  const catalogById = useMemo(() => new Map(exercises.map(e => [e.id, e])), [exercises]);
  const catalogByName = useMemo(() => new Map(exercises.map(e => [e.name.toLowerCase().trim(), e])), [exercises]);
  const minutes = useMemo(() => estimateWorkoutMinutes(day.exercises, defaultRestSeconds, exercises), [day.exercises, defaultRestSeconds, exercises]);
  const hasRestRange = useMemo(() => day.exercises.some(exercise => draftRestRange(exercise) !== null), [day.exercises]);
  const dimmed = useMemo(() => exercisesNotTraining(day.exercises, selectedMuscle, exercises), [selectedMuscle, day.exercises, exercises]);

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

  const context = dayContext(day);
  if (!day.exercises.length) return <>
    {context && <p className="day-context">{context}</p>}
    {day.notes && <p className="day-note">{day.notes}</p>}
    <p className="muted">No exercises are scheduled for this day.</p>
  </>;

  const positions = new Map(day.exercises.map((exercise, index) => [exercise.lineId, index + 1]));
  const figures = <WorkoutPreviewSummary exercises={day.exercises} minutes={minutes} restRange={hasRestRange} />;
  return <>
    {context && <p className="day-context">{context}</p>}
    {showMuscles ? <DayMuscles lead={figures} summary={muscleSummary} selectedMuscle={selectedMuscle} onMuscleSelect={onMuscleSelect} /> : figures}
    {summaryFooter}
    {day.notes && <p className="day-note">{day.notes}</p>}
    {notice}
    <DayExercises exercises={day.exercises} selectedMuscle={selectedMuscle} dimmed={dimmed} showTotal={false}>
      <ol className="readonly-day-exercises">
        {/* Keyed by place: a saved copy and the server's own name their lines differently, and one takes over from the other on screen. */}
        {groups.map((group, groupIndex) => <li key={groupIndex} className={group.length > 1 ? 'is-superset' : undefined}>
          {group.length > 1 && <SupersetGroupHeader sequenceGroup={group[0].sequenceGroup} count={group.length} />}
          {group.map((exercise, index) => {
            const catalogExercise = exercise.exerciseId ? catalogById.get(exercise.exerciseId) : catalogByName.get(exercise.sourceName.toLowerCase().trim());
            const resolvedExerciseId = exercise.exerciseId ?? catalogExercise?.id;
            return (
              <ReadOnlyExercise
                key={index}
                place={group.length > 1 ? `${getSupersetGroup(exercise.sequenceGroup)}${index + 1}` : String(positions.get(exercise.lineId))}
                exercise={exercise}
                name={draftExerciseName(exercise, exercises)}
                muscle={lineThumbMuscle(draftExerciseName(exercise, exercises), catalogExercise)}
                trackRir={trackRir}
                dimmed={dimmed?.has(exercise.lineId) ?? false}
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

/// A printed range reads as the range; the workout starts at its average and the menu offers Minimal
/// or Maximal.
function restLabel(exercise: DraftExercise, defaultRestSeconds: number): string {
  const range = draftRestRange(exercise);
  if (range) return `Rest ${formatRest(range.minSeconds)}–${formatRest(range.maxSeconds)}`;
  const rest = plannedRestSeconds(exercise);
  return rest != null ? exerciseRestLabel(rest) : `${exerciseRestLabel(defaultRestSeconds)} (default)`;
}

function ReadOnlyExercise({ exercise, place, name, muscle, trackRir, dimmed, last, loads, resolvedExerciseId, timed, defaultRestSeconds }: {
  exercise: DraftExercise;
  /** Where it comes in the day: "3", or "A2" in a superset. */
  place: string;
  name: string;
  muscle: string | null;
  trackRir: boolean;
  dimmed: boolean;
  last?: string;
  loads?: readonly (string | null | undefined)[];
  resolvedExerciseId?: string | null;
  timed: boolean;
  defaultRestSeconds: number;
}) {
  return <div className={`readonly-exercise ${dimmed ? 'exercise-dimmed' : ''}`}>
    <span className="readonly-exercise-figure">
      <MuscleThumb muscle={muscle ?? ''} shade={1} aspect={1} className="readonly-exercise-thumb" />
      <span className="readonly-exercise-place" aria-hidden="true">{place}</span>
    </span>
    <div className="readonly-exercise-head">
      <strong className="readonly-exercise-name">{name}</strong>
      <span className="readonly-exercise-rest"><Timer size={14} aria-hidden="true" />{restLabel(exercise, defaultRestSeconds)}</span>
      {last && <span className="readonly-exercise-last">{last}</span>}
      <GymAvailabilityBadge exerciseId={resolvedExerciseId ?? exercise.exerciseId} />
    </div>
    <SetLines lines={summarizeSets(exercise.sets, trackRir, loads, timed)} />
    <SetNoteList sets={exercise.sets} />
    {exercise.notes && <p className="readonly-exercise-note">{exercise.notes}</p>}
  </div>;
}
