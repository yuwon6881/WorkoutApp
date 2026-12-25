import { useContext, useEffect, useMemo, useState } from 'react';
import { Play, WifiOff } from 'lucide-react';
import type { Exercise, Session, Template, Unit } from '../types';
import { lastPerformedLabel } from '../lib/lastPerformed';
import { estimateWorkoutMinutes } from '../lib/workoutEstimate';
import { draftRestRange } from '../lib/restRange';
import { useLastPerformed } from './useLastPerformed';
import { useStartPreviewLoads } from './useStartPreviewLoads';
import { api, ApiError } from '../lib/api';
import { templateToDraft } from '../lib/activeSlot';
import { preparedSessionToPreview } from '../lib/preparedWorkoutPreview';
import { viewReadCache } from '../lib/viewReadCache';
import { useViewReadScope } from '../lib/viewReadScope';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { OfflineMessage } from './ui/OfflineMessage';
import { Modal } from './ui/Modal';
import { ReadOnlyDay } from './ReadOnlyDay';
import { WorkoutDaySkeleton } from './WorkoutDaySkeleton';
import { GymSwitcher } from './GymSwitcher';
import { WorkoutPreviewSummary } from './WorkoutPreviewSummary';
import { GymAvailabilityContext, useGymAvailabilityCheck } from '../lib/gymAvailability';
import './ProgramDaySheet.css';

const SLOW_PREVIEW_MS = 4000;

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
  /** The saved copy was planned for another gym, or before newer workouts. */
  outdated?: 'gym' | 'history' | null;
  live?: boolean;
};

export function WorkoutPreviewModal(props: PreviewProps) {
  // The server coming back must not swap the plan under someone about to start the saved copy.
  const [readingSaved, setReadingSaved] = useState(false);
  const saved = Boolean(props.savedWorkout);
  if (props.live === false && saved && !readingSaved) setReadingSaved(true);
  return props.live === false || (readingSaved && saved)
    ? <SavedWorkoutPreview {...props} />
    : <LiveWorkoutPreview {...props} />;
}

function readCachedTemplate(scope: string | null, templateId: string): Template | null {
  if (!scope) return null;
  const key = `${scope}:template:${templateId}`;
  return viewReadCache.get<Template>(key, 1) ?? viewReadCache.getStale<Template>(key) ?? null;
}

function SavedWorkoutPreview({ templateId, name, savedWorkout, outdated, exercises, unit, defaultRestSeconds, onClose, onStart }: PreviewProps) {
  const scope = useViewReadScope();
  const cachedTemplate = useMemo(() => (savedWorkout ? null : readCachedTemplate(scope, templateId)), [savedWorkout, scope, templateId]);
  return <Modal title={cachedTemplate?.name ?? name} wide className="day-detail-modal" onClose={onClose}>
    <div className="modal-body day-detail-modal-body">
      {savedWorkout
        ? <SavedWorkoutDetails workout={savedWorkout} outdated={outdated} exercises={exercises} unit={unit} defaultRestSeconds={defaultRestSeconds} />
        : cachedTemplate
          ? <CachedTemplateDetails template={cachedTemplate} exercises={exercises} unit={unit} defaultRestSeconds={defaultRestSeconds} />
          : <OfflineMessage>This workout loads here when you’re back online.</OfflineMessage>}
    </div>
    <div className="modal-actions">
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!savedWorkout} onClick={() => onStart(templateId, true)}>
        <Play size={14} fill="currentColor" />Start workout
      </Button>
    </div>
  </Modal>;
}

function CachedTemplateDetails({ template, exercises, unit, defaultRestSeconds }: {
  template: Template; exercises: Exercise[]; unit: Unit; defaultRestSeconds: number;
}) {
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(null);
  const day = useMemo(() => templateToDraft(template), [template]);
  const { loads: setLoads } = useStartPreviewLoads(template.id, day, exercises, unit, 0, false);
  const minutes = useMemo(() => estimateWorkoutMinutes(day.exercises, defaultRestSeconds, exercises), [day.exercises, defaultRestSeconds, exercises]);
  const hasRange = useMemo(() => day.exercises.some(exercise => draftRestRange(exercise) !== null), [day.exercises]);
  return <>
    <p className="preview-offline-notice" role="status"><WifiOff size={15} aria-hidden="true" /><span>Connect to start this workout.</span></p>
    <WorkoutPreviewSummary exercises={day.exercises} minutes={minutes} restRange={hasRange} />
    {template.note && <p className="muted small-copy">{template.note}</p>}
    <ReadOnlyDay
      day={day}
      exercises={exercises}
      setLoads={setLoads}
      defaultRestSeconds={defaultRestSeconds}
      selectedMuscle={selectedMuscle}
      onMuscleSelect={setSelectedMuscle}
      showMuscles={exercises.length > 0} showSetTotal={false}
    />
  </>;
}

function SavedWorkoutDetails({ workout, outdated, exercises, unit, defaultRestSeconds }: {
  workout: Session; outdated?: PreviewProps['outdated']; exercises: Exercise[]; unit: Unit; defaultRestSeconds: number;
}) {
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(null);
  const preview = useMemo(() => preparedSessionToPreview(workout, unit, exercises), [workout, unit, exercises]);
  const minutes = useMemo(
    () => estimateWorkoutMinutes(preview.day.exercises, defaultRestSeconds, preview.exercises),
    [preview.day.exercises, defaultRestSeconds, preview.exercises]
  );
  const hasRange = useMemo(
    () => preview.day.exercises.some(exercise => draftRestRange(exercise) !== null),
    [preview.day.exercises]
  );
  return <>
    <p className="preview-offline-notice" role="status"><WifiOff size={15} aria-hidden="true" /><span>
      Saved on this device{outdated === 'gym' ? ', with targets planned for another gym' : outdated === 'history' ? ', with targets from older history' : ''}. Ready to start.
    </span></p>
    <WorkoutPreviewSummary exercises={preview.day.exercises} minutes={minutes} restRange={hasRange} />
    {workout.note && <p className="muted small-copy">{workout.note}</p>}
    <ReadOnlyDay
      day={preview.day}
      exercises={preview.exercises}
      setLoads={preview.setLoads}
      defaultRestSeconds={defaultRestSeconds}
      selectedMuscle={selectedMuscle}
      onMuscleSelect={setSelectedMuscle}
      showMuscles={exercises.length > 0} showSetTotal={false}
    />
  </>;
}

function LiveWorkoutPreview({ templateId, name, exercises, unit, defaultRestSeconds, onClose, onStart, savedWorkout }: PreviewProps) {
  const checkGym = useGymAvailabilityCheck();
  const scope = useViewReadScope();
  // Without the catalog every exercise would read as available, so the preview waits for it.
  const { requirementsReady = true } = useContext(GymAvailabilityContext);
  const [template, setTemplate] = useState<Template | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [slow, setSlow] = useState(false);
  const [useSaved, setUseSaved] = useState(false);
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
  const ready = Boolean(template && day && requirementsReady && loadsSettled);
  const showingSaved = Boolean(savedWorkout && (useSaved || (error && !ready)));
  const fallbackCached = useMemo(
    () => (error && !ready && !savedWorkout ? readCachedTemplate(scope, templateId) : null),
    [error, ready, savedWorkout, scope, templateId]
  );
  // Waking Nutrition (and the token exchange that reaches it) takes longer than Start may wait, so
  // it begins while the plan is read. It is not aborted on close: Start closes this preview, and the
  // finished read is what Start reuses. Nutrition is advisory, so a failure here stays silent.
  useEffect(() => { api.warmNutritionContext().catch(() => undefined); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setTemplate(null);
    setError('');
    setSlow(false);
    setUseSaved(false);
    api.getTemplate(templateId, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (scope) viewReadCache.set(`${scope}:template:${templateId}`, 1, value);
      setTemplate(value);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof ApiError ? failure.message : 'Workout details could not be loaded.');
    });
    return () => controller.abort();
  }, [templateId, retry, scope]);
  useEffect(() => {
    if (ready || error || useSaved || !savedWorkout) { setSlow(false); return; }
    const timer = setTimeout(() => setSlow(true), SLOW_PREVIEW_MS);
    return () => clearTimeout(timer);
  }, [ready, error, useSaved, savedWorkout, templateId, retry]);
  return <Modal title={template?.name ?? fallbackCached?.name ?? name} wide className="day-detail-modal" onClose={onClose}>
    <div className="modal-body day-detail-modal-body">
      {showingSaved && savedWorkout ? (
        <SavedWorkoutDetails workout={savedWorkout} exercises={exercises} unit={unit} defaultRestSeconds={defaultRestSeconds} />
      ) : fallbackCached ? (
        <CachedTemplateDetails template={fallbackCached} exercises={exercises} unit={unit} defaultRestSeconds={defaultRestSeconds} />
      ) : ready && template && day ? <>
        <WorkoutPreviewSummary
          exercises={day.exercises}
          minutes={minutes}
          restRange={hasRange}
          footer={<GymSwitcher quiet />}
        />
        {template.note && <p className="muted small-copy">{template.note}</p>}
        {unavailable[0] && !unavailable[0].available && <p className="workout-preview-gym-note small-copy" role="note">
          {unavailable.length === 1 ? '1 exercise needs' : `${unavailable.length} exercises need`} something {unavailable[0].gymName} does
          not have. You can swap {unavailable.length === 1 ? 'it' : 'them'} once the workout starts.
        </p>}
        <ReadOnlyDay day={day} exercises={exercises} lastLabels={lastLabels} setLoads={setLoads} defaultRestSeconds={defaultRestSeconds}
          selectedMuscle={selectedMuscle} onMuscleSelect={setSelectedMuscle} showSetTotal={false} />
      </> : error ? <CardFeedback title="Could not load workout preview" message={error}
        action={{ label: 'Retry', onClick: () => setRetry(value => value + 1) }} />
        : <>
          {slow && savedWorkout && <CardFeedback tone="warning" title="Still connecting…"
            message="You can wait for the live plan, or open the copy saved on this device."
            action={{ label: 'Use saved copy', onClick: () => setUseSaved(true) }} />}
          <WorkoutDaySkeleton label="Loading workout preview…" summary />
        </>}
    </div>
    <div className="modal-actions">
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={(!template && !showingSaved) || (!showingSaved && template?.isRestDay)} onClick={() => onStart(templateId, showingSaved)}>
        <Play size={14} fill="currentColor" />Start workout
      </Button>
    </div>
  </Modal>;
}
