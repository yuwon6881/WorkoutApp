import { useMemo, type ReactNode } from 'react';
import { ChevronRight, Lock, Moon } from 'lucide-react';
import type { DraftWorkout, Exercise } from '../types';
import { getPlannedMuscleCredits } from '../lib/programMuscles';
import { draftExerciseName } from '../lib/draftExerciseSwap';
import type { ExerciseEditing } from '../lib/exerciseEditScope';
import { dayTitle, isGenericDayTitle } from '../lib/dayTitle';
import { Button } from './ui/Button';
import { MuscleThumb } from './MuscleThumb';
import { ProgramMusclePreview } from './ProgramMusclePreview';
import { DayExercisePreview } from './DayExercisePreview';
import './ProgramDayList.css';

const LEADING_MUSCLES = 3;

/// One line per day when collapsed: what it is called, how much is in it, which exercises it holds
/// and, where there is room, the muscles it trains most. Clicking a workout day opens a modal with
/// the full details.
export function DayRow({
  day,
  index,
  onOpen,
  exercises = [],
  handle,
  menu,
  lockLabel
}: {
  day: DraftWorkout;
  index: number;
  onOpen: () => void;
  exercises?: Exercise[];
  handle?: ReactNode;
  menu?: ReactNode;
  /// Set for a day the active run has already passed (Done, Skipped, Past); it is shown but not edited.
  lockLabel?: string;
}) {
  const previewNames = useMemo(
    () => day.isRestDay ? [] : day.exercises.map(exercise => draftExerciseName(exercise, exercises)),
    [day.exercises, day.isRestDay, exercises]
  );

  const leadingMuscles = useMemo(
    () => day.isRestDay ? [] : getPlannedMuscleCredits(day.exercises, exercises).muscles.slice(0, LEADING_MUSCLES),
    [day.exercises, day.isRestDay, exercises]
  );

  const rawTitle = dayTitle(day.name, index + 1);
  const isGenericDay = isGenericDayTitle(rawTitle);
  const isGenericRest = day.isRestDay && (isGenericDay || rawTitle.toLowerCase() === 'rest day');
  const dayNumber = index + 1;
  const accessibleName = day.name?.trim() || `Day ${dayNumber}`;

  const displayTitle = day.isRestDay
    ? (isGenericRest ? `Day ${dayNumber}` : (rawTitle || day.name?.trim() || 'Rest day'))
    : (isGenericDay ? (day.name?.trim() || `Day ${dayNumber}`) : rawTitle);

  return (
    <section
      className={`draft-day pdl-day-card ${day.isRestDay ? 'rest-day pdl-rest-day' : ''}`}
      data-import-day={day.lineId}
    >
      <div className="draft-day-row pdl-day-row">
        {handle}
        {day.isRestDay ? (
          <div className="draft-day-summary draft-day-summary-static pdl-day-summary pdl-day-summary-static">
            <span className="pdl-day-badge pdl-day-badge-rest" aria-hidden="true">
              <Moon size={18} className="pdl-rest-icon" />
            </span>
            <div className="pdl-day-content">
              <div className="pdl-day-title-row">
                <strong className="pdl-day-title pdl-rest-title">{displayTitle}</strong>
                <span className="tiny-label rest-badge pdl-rest-badge">Rest day</span>
                {lockLabel && <span className="pill pdl-lock-tag"><Lock size={12} aria-hidden="true" />{lockLabel}</span>}
                {day.focus && <span className="day-focus-tag pdl-day-focus-tag">{day.focus}</span>}
              </div>
              <div className="pdl-day-meta pdl-rest-meta">
                <span>{day.focus ? `Day ${dayNumber} · ${day.focus}` : `Day ${dayNumber} · Recovery & rest`}</span>
              </div>
            </div>
          </div>
        ) : (
          <Button
            presentation="plain"
            className="draft-day-summary pdl-day-summary"
            aria-label={lockLabel ? `${accessibleName}, ${lockLabel}, read-only` : accessibleName}
            onClick={onOpen}
          >
            <span className="pdl-day-badge" aria-hidden="true">
              <span className="pdl-day-badge-prefix">Day</span>
              <span className="pdl-day-badge-number">{dayNumber}</span>
            </span>
            <div className="pdl-day-content">
              <div className="pdl-day-title-row">
                <strong className="pdl-day-title">{displayTitle}</strong>
                {lockLabel && <span className="pill pdl-lock-tag"><Lock size={12} aria-hidden="true" />{lockLabel}</span>}
                {day.focus && <span className="day-focus-tag pdl-day-focus-tag">{day.focus}</span>}
                {day.phase?.toLowerCase().includes('deload') && (
                  <span className="pill pill-accent pdl-day-deload-tag">Deload</span>
                )}
              </div>
              <div className="pdl-day-meta">
                <span className="tiny-label draft-day-count pdl-day-count">
                  {day.exercises.length === 0 ? 'No exercises' : `${day.exercises.length} ${day.exercises.length === 1 ? 'exercise' : 'exercises'}`}
                </span>
                {previewNames.length > 0 && <DayExercisePreview names={previewNames} />}
              </div>
            </div>
            {leadingMuscles.length > 0 && <span className="pdl-day-muscles" aria-hidden="true"
              title={`Mostly ${leadingMuscles.map(entry => entry.muscle).join(', ')}`}>
              {leadingMuscles.map(({ muscle }) => <MuscleThumb key={muscle} muscle={muscle} shade={1} aspect={1} className="pdl-day-muscle" />)}
            </span>}
            {/* A row with a menu keeps its trailing edge for that; any other says it opens. */}
            {!menu && <ChevronRight size={18} className="pdl-day-chevron" aria-hidden="true" />}
          </Button>
        )}
        {menu}
      </div>
    </section>
  );
}

/**
 * The content that was previously shown inline when a day row was expanded.
 * Now shown inside a modal, including muscle tiles and the day editor.
 */
export function DayDetailContent({
  day,
  exercises,
  onChange,
  editing,
  onCustomExerciseCreated,
  DayEditorComponent,
  getRepRangeMemory,
  selectedMuscle,
  onMuscleSelect
}: {
  day: DraftWorkout;
  exercises: Exercise[];
  onChange: (day: DraftWorkout) => Promise<void>;
  editing: ExerciseEditing;
  onCustomExerciseCreated?: () => Promise<void>;
  getRepRangeMemory: (exerciseLineId: string) => Map<number, number>;
  DayEditorComponent: typeof import('./ProgramDayEditor').DayEditor;
  selectedMuscle: string | null;
  onMuscleSelect: (muscle: string | null) => void;
}) {
  const muscleSummary = useMemo(() => getPlannedMuscleCredits(day.exercises, exercises), [day.exercises, exercises]);

  return (
    <DayEditorComponent
      day={day}
      exercises={exercises}
      onChange={onChange}
      editing={editing}
      onCustomExerciseCreated={onCustomExerciseCreated}
      getRepRangeMemory={getRepRangeMemory}
      selectedMuscle={selectedMuscle}
    >
      {day.exercises.length > 0 && (
        <div className="draft-day-muscles">
          <ProgramMusclePreview summary={muscleSummary} selectedMuscle={selectedMuscle} onMuscleSelect={onMuscleSelect} />
        </div>
      )}
    </DayEditorComponent>
  );
}
