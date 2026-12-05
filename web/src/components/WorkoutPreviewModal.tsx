import { useContext, useEffect, useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import type { Exercise, Session, Template, Unit } from '../types';
import { lastPerformedLabel } from '../lib/lastPerformed';
import { estimateWorkoutMinutes } from '../lib/workoutEstimate';
import { draftRestRange } from '../lib/restRange';
import { useLastPerformed } from './useLastPerformed';
import { useStartPreviewLoads } from './useStartPreviewLoads';
import { api, ApiError } from '../lib/api';
import { templateToDraft } from '../lib/activeSlot';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { Modal } from './ui/Modal';
import { ReadOnlyDay } from './ReadOnlyDay';
import { WorkoutDaySkeleton } from './WorkoutDaySkeleton';
import { GymSwitcher } from './GymSwitcher';
import { WorkoutPreviewSummary } from './WorkoutPreviewSummary';
import { GymAvailabilityContext, useGymAvailabilityCheck } from '../lib/gymAvailability';
import './ImportDaySheet.css';

type PreviewProps = {
  templateId: string;
  unit: Unit;
  /** The account's rest when the plan names none. */
  defaultRestSeconds: number;
  name: string;
  exercises: Exercise[];
  onClose: () => void;
  onStart: (id: string, useSavedPlan?: boolean) => void;
  savedWorkout?: Session | null;
  live?: boolean;
};

export function WorkoutPreviewModal(props: PreviewProps) {
  return props.live === false
    ? <SavedWorkoutPreview {...props} />
    : <LiveWorkoutPreview {...props} />;
}

function SavedWorkoutPreview({ templateId, name, savedWorkout, onClose, onStart }: PreviewProps) {
  return <Modal title={name} wide className="day-detail-modal" onClose={onClose}>
    <div className="modal-body day-detail-modal-body">
      {savedWorkout ? <SavedWorkoutDetails workout={savedWorkout} /> : <p role="status">Connect to load this workout on this device.</p>}
    </div>
    <div className="modal-actions">
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!savedWorkout} onClick={() => onStart(templateId, true)}>
        <Play size={14} fill="currentColor" />Start workout
      </Button>
    </div>
  </Modal>;
}

function SavedWorkoutDetails({ workout }: { workout: Session }) {
  return <>
    <p className="muted small-copy">Saved on this device. You can start now and sync when connected.</p>
    <ol className="readonly-day-exercises">
      {workout.exercises.map(exercise => <li key={exercise.id} className="readonly-exercise">
        <div className="readonly-exercise-head">
          <strong className="readonly-exercise-name">{exercise.name}</strong>
          <span className="readonly-exercise-rest">{exercise.sets.filter(set => !set.warmup).length} working sets</span>
        </div>
        {exercise.note && <p className="small-copy">{exercise.note}</p>}
      </li>)}
    </ol>
  </>;
}

function LiveWorkoutPreview({ templateId, name, exercises, unit, defaultRestSeconds, onClose, onStart, savedWorkout }: PreviewProps) {
  const checkGym = useGymAvailabilityCheck();
  // Without the catalog every exercise would read as available, so the preview waits for it.
  const { requirementsReady = true } = useContext(GymAvailabilityContext);
  const [template, setTemplate] = useState<Template | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(null);
  const lastPerformed = useLastPerformed(true);
  const day = useMemo(() => template ? templateToDraft(template) : null, [template]);
  const { loads: setLoads, settled: loadsSettled } = useStartPreviewLoads(templateId, day, exercises, unit);
  const lastLabels = useMemo(() => {
    const labels = new Map<string, string>();
    const catalog = new Map(exercises.map(exercise => [exercise.id, exercise]));
    for (const [id, last] of lastPerformed) {
      const label = lastPerformedLabel(last, unit, catalog.get(id) ?? {});
      if (label) labels.set(id, label);
    }
    return labels;
  }, [lastPerformed, exercises, unit]);
  const minutes = day ? estimateWorkoutMinutes(day.exercises, defaultRestSeconds, exercises) : null;
  const hasRange = (day?.exercises ?? []).some(exercise => draftRestRange(exercise) !== null);
  const unavailable = (day?.exercises ?? []).map(exercise => checkGym(exercise.exerciseId)).filter(result => !result.available);
  // Waking Nutrition (and the token exchange that reaches it) takes longer than Start may wait, so
  // it begins while the plan is read. It is not aborted on close: Start closes this preview, and the
  // finished read is what Start reuses. Nutrition is advisory, so a failure here stays silent.
  useEffect(() => { api.warmNutritionContext().catch(() => undefined); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setTemplate(null);
    setError('');
    api.getTemplate(templateId, controller.signal).then(value => {
      if (!controller.signal.aborted) setTemplate(value);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof ApiError ? failure.message : 'Workout details could not be loaded.');
    });
    return () => controller.abort();
  }, [templateId, retry]);
  return <Modal title={template?.name ?? name} wide className="day-detail-modal" onClose={onClose}>
    <div className="modal-body day-detail-modal-body">
      {template && day && requirementsReady && loadsSettled ? <>
        <WorkoutPreviewSummary exercises={day.exercises} minutes={minutes} restRange={hasRange} />
        {/* Switching here makes the workout record that gym and follow its weights. It is rarely
            changed, so it stays a quiet trailing control rather than a full-width field. */}
        <GymSwitcher quiet />
        {template.note && <p className="muted small-copy">{template.note}</p>}
        {unavailable[0] && !unavailable[0].available && <p className="workout-preview-gym-note small-copy" role="note">
          {unavailable.length === 1 ? '1 exercise needs' : `${unavailable.length} exercises need`} something {unavailable[0].gymName} does
          not have. You can swap {unavailable.length === 1 ? 'it' : 'them'} once the workout starts.
        </p>}
        <ReadOnlyDay day={day} exercises={exercises} lastLabels={lastLabels} setLoads={setLoads} defaultRestSeconds={defaultRestSeconds}
          selectedMuscle={selectedMuscle} onMuscleSelect={setSelectedMuscle} />
      </> : savedWorkout && !template?.isRestDay ? <SavedWorkoutDetails workout={savedWorkout} /> : error ? <CardFeedback title="Could not load workout preview" message={error}
        action={{ label: 'Retry', onClick: () => setRetry(value => value + 1) }} />
        : <WorkoutDaySkeleton label="Loading workout preview…" summary />}
    </div>
    <div className="modal-actions">
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={(!template && !savedWorkout) || template?.isRestDay} onClick={() => onStart(templateId, !template)}>
        <Play size={14} fill="currentColor" />Start workout
      </Button>
    </div>
  </Modal>;
}
