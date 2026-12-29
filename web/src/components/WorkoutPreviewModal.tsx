import { useContext, useEffect, useMemo, useState } from 'react';
import { CalendarSync, CircleCheck, History, Play, WifiOff } from 'lucide-react';
import type { Exercise, Session, Template, Unit } from '../types';
import { lastPerformedLabel } from '../lib/lastPerformed';
import { useLastPerformed } from './useLastPerformed';
import { useStartPreviewLoads } from './useStartPreviewLoads';
import { api, ApiError } from '../lib/api';
import { templateToDraft } from '../lib/activeSlot';
import { preparedSessionToPreview } from '../lib/preparedWorkoutPreview';
import { previewPlan, type PreviewConnection } from '../lib/previewPlan';
import { viewReadCache } from '../lib/viewReadCache';
import { useViewReadScope } from '../lib/viewReadScope';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { LiftLoader } from './ui/LiftLoader';
import { OfflineMessage } from './ui/OfflineMessage';
import { Modal } from './ui/Modal';
import { ReadOnlyDay } from './ReadOnlyDay';
import { WorkoutDaySkeleton } from './WorkoutDaySkeleton';
import { GymSwitcher } from './GymSwitcher';
import { GymAvailabilityContext, useGymAvailabilityCheck } from '../lib/gymAvailability';
import './ProgramDaySheet.css';

/// A server that is awake answers sooner than this, and then nothing needs to be said.
const QUIET_MS = 700;
/// Long enough that a tap meant for the workout shown a moment ago does not start the one that replaced it.
const MOVED_MS = 900;

type PreviewProps = {
  templateId: string;
  unit: Unit;
  name: string;
  exercises: Exercise[];
  onClose: () => void;
  onStart: (id: string, useSavedPlan?: boolean) => void;
  savedWorkout?: Session | null;
  /** The saved copy was planned for another gym, or before newer workouts. */
  outdated?: 'gym' | 'history' | null;
  connection?: PreviewConnection;
  /** It took the place of the workout this device had expected to be next. */
  moved?: boolean;
};

function readCachedTemplate(scope: string | null, templateId: string, current = false): Template | null {
  if (!scope) return null;
  const key = `${scope}:template:${templateId}`;
  return viewReadCache.get<Template>(key, 1) ?? (current ? null : viewReadCache.getStale<Template>(key)) ?? null;
}

/// The day a Start is about to begin. The copy saved on this device, or the plan as it was last read, is
/// on screen at once and the server's own takes its place when it answers, in the same list, so nothing
/// waits for a server that is still waking up (lib/previewPlan.ts says which one is shown and started).
export function WorkoutPreviewModal({ templateId, name, exercises, unit, onClose, onStart, savedWorkout = null, outdated, connection = 'live', moved = false }: PreviewProps) {
  const scope = useViewReadScope();
  const checkGym = useGymAvailabilityCheck();
  // Without the catalog every exercise would read as available, so the server's plan waits for it.
  const { requirementsReady = true } = useContext(GymAvailabilityContext);
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(null);

  // Once read without a connection, the saved copy stays: coming back must not swap the plan under
  // someone about to start it.
  const [readingSaved, setReadingSaved] = useState(false);
  if (connection === 'offline' && savedWorkout && !readingSaved) setReadingSaved(true);
  const reach = readingSaved && savedWorkout ? 'offline' : connection;
  // The app drops a copy the server has outdated; it still fills the screen until the new plan is here.
  const [held, setHeld] = useState(savedWorkout);
  if (savedWorkout && savedWorkout.id !== held?.id) setHeld(savedWorkout);

  const { template: read, error, retry } = useTemplate(templateId, scope, reach === 'live');
  const live = reach === 'live' ? read : null;
  const remembered = useMemo(() => readCachedTemplate(scope, templateId), [scope, templateId]);
  const current = useMemo(() => readCachedTemplate(scope, templateId, true), [scope, templateId]);
  const template = live ?? (reach === 'live' && !error ? current : remembered);
  const planned = useMemo(() => template ? templateToDraft(template) : null, [template]);
  const { loads, settled } = useStartPreviewLoads(templateId, planned, exercises, unit, 0, reach === 'live');
  const drawable = Boolean(template) && settled && requirementsReady;
  const plan = previewPlan({
    connection: reach, failed: Boolean(error), ready: Boolean(live) && drawable,
    saved: Boolean(savedWorkout), outdated: Boolean(outdated), held: Boolean(held), known: Boolean(template), drawable, rest: Boolean(template?.isRestDay)
  });

  // The server had something newer than the copy on screen: say so once it has taken its place.
  const [replaced, setReplaced] = useState(false);
  if (plan.shows === 'saved' && !savedWorkout && !replaced) setReplaced(true);

  const saved = useMemo(() => held ? preparedSessionToPreview(held, unit, exercises, remembered) : null, [held, unit, exercises, remembered]);
  const shown = plan.shows === 'saved' ? saved
    : plan.shows === 'plan' && planned ? { day: planned, setLoads: loads, exercises } : null;
  // With no server to ask, there is no gym to switch to and nothing to compare this one with.
  const alone = plan.notice === 'saved' || plan.notice === 'connect';
  const lastLabels = useLastLabels(exercises, unit);
  const unavailable = (shown?.day.exercises ?? []).map(exercise => checkGym(exercise.exerciseId)).filter(result => !result.available);
  const [settling, setSettling] = useState(moved);
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), MOVED_MS);
    return () => clearTimeout(timer);
  }, [settling]);
  // Waking Nutrition (and the token exchange that reaches it) takes longer than Start may wait, so
  // it begins while the plan is read. It is not aborted on close: Start closes this preview, and the
  // finished read is what Start reuses. Nutrition is advisory, so a failure here stays silent.
  useEffect(() => { if (reach === 'live') api.warmNutritionContext().catch(() => undefined); }, [reach]);

  return <Modal title={template?.name ?? name} wide className="day-detail-modal" onClose={onClose}>
    <div className="modal-body day-detail-modal-body">
      {moved && <p className="preview-offline-notice" role="status"><CalendarSync size={15} aria-hidden="true" /><span>Your plan moved on, so this is your next workout now.</span></p>}
      {shown ? <>
        {plan.notice && <p className="preview-offline-notice" role="status">
          {plan.notice === 'outdated' ? <History size={15} aria-hidden="true" /> : <WifiOff size={15} aria-hidden="true" />}
          <span>{noticeText(plan.notice, outdated)}</span>
        </p>}
        <ReadOnlyDay day={shown.day} exercises={shown.exercises} setLoads={shown.setLoads}
          lastLabels={lastLabels} selectedMuscle={selectedMuscle} onMuscleSelect={setSelectedMuscle} showMuscles={exercises.length > 0}
          summaryFooter={!alone && <GymSwitcher quiet disabled={reach !== 'live'} />}
          notice={!alone && unavailable[0] && !unavailable[0].available && <p className="workout-preview-gym-note small-copy" role="note">
            {unavailable.length === 1 ? '1 exercise needs' : `${unavailable.length} exercises need`} something {unavailable[0].gymName} does
            not have. You can swap {unavailable.length === 1 ? 'it' : 'them'} once the workout starts.
          </p>} />
      </> : plan.shows === 'nothing' ? <OfflineMessage>This workout loads here when you’re back online.</OfflineMessage>
        : plan.shows === 'error' ? <CardFeedback title="Could not load workout preview" message={error} action={{ label: 'Retry', onClick: retry }} />
          : <WorkoutDaySkeleton label="Loading workout preview…" />}
    </div>
    <div className="modal-actions preview-actions">
      {plan.checking && <PreviewChecking>{shown && plan.starts ? 'Checking for changes…' : 'Connecting…'}</PreviewChecking>}
      {replaced && plan.shows === 'plan' && !plan.checking && <span className="preview-checking" role="status"><CircleCheck size={15} aria-hidden="true" />Updated to your latest plan</span>}
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={plan.starts === null || settling} onClick={() => onStart(templateId, plan.starts === 'saved')}>
        <Play size={14} fill="currentColor" />Start workout
      </Button>
    </div>
  </Modal>;
}

function noticeText(notice: 'saved' | 'connect' | 'outdated', outdated: PreviewProps['outdated']): string {
  if (notice === 'connect') return 'Connect to start this workout.';
  if (notice === 'outdated') return `These targets ${outdated === 'gym' ? 'were planned for another gym' : 'are from before your latest workouts'}. Start now, or wait a moment for new ones.`;
  return `Saved on this device${outdated === 'gym' ? ', with targets planned for another gym' : outdated === 'history' ? ', with targets from older history' : ''}. Ready to start.`;
}

/// The server's copy of the plan, read while there is a server to ask.
function useTemplate(templateId: string, scope: string | null, live: boolean) {
  const [template, setTemplate] = useState<Template | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!live) return;
    const controller = new AbortController();
    setError('');
    api.getTemplate(templateId, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      if (scope) viewReadCache.set(`${scope}:template:${templateId}`, 1, value);
      setTemplate(value);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof ApiError ? failure.message : 'Workout details could not be loaded.');
    });
    return () => controller.abort();
  }, [templateId, attempt, scope, live]);
  return { template, error, retry: () => setAttempt(value => value + 1) };
}

/// "Last: …" lines by library exercise. A read that starts over keeps the lines already on screen.
function useLastLabels(exercises: Exercise[], unit: Unit): ReadonlyMap<string, string> {
  const lastPerformed = useLastPerformed(true);
  const labels = useMemo(() => {
    const result = new Map<string, string>();
    const catalog = new Map(exercises.map(exercise => [exercise.id, exercise]));
    for (const [id, last] of lastPerformed) {
      const label = lastPerformedLabel(last, unit, catalog.get(id) ?? {});
      if (label) result.set(id, label);
    }
    return result;
  }, [lastPerformed, exercises, unit]);
  const [kept, setKept] = useState(labels);
  if (labels.size && labels !== kept) setKept(labels);
  return labels.size ? labels : kept;
}

/// Said beside Start, which works meanwhile, and only once the server is slow enough to notice.
function PreviewChecking({ children }: { children: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), QUIET_MS);
    return () => clearTimeout(timer);
  }, []);
  return slow && <span className="preview-checking" role="status"><LiftLoader size="sm" />{children}</span>;
}
