import { useEffect, useMemo, useRef, useState } from 'react';
import type { Exercise, LoggedSet, Preferences, RestMutationInput, Session, SessionRest } from '../types';
import { api } from '../lib/api';
import type { SaveQueue } from '../lib/queue';
import { completedSets, plannedSets } from '../lib/training';
import { withLiveAdjustment, withLoggedSetEdit } from '../lib/liveAdjustment';
import { useFillProvenance } from './useFillProvenance';
import { exerciseLoadGrid, withLoadGrid } from '../lib/exerciseLoadGrid';
import { useLoadGridChanges } from './useLoadGridChanges';
import type { ExerciseLoadSettings } from '../lib/exerciseLoads';
import { useTrackRir } from '../lib/trackRir';
import { exerciseListChanged, indexAfterMove, indexAfterRemoval, isUnplannedWorkout, setOrderProblem, withExerciseMoved, withServerFlags } from '../lib/workoutDraft';
import { exerciseSetCounts } from '../lib/workoutShare';
import { nextUpSet, type AdvanceOptions } from '../lib/workoutLogging';
import { initialActiveIndex } from '../lib/workoutFocus';
import { useAfterLog } from './useAfterLog';
import { useWorkoutFocus } from './useWorkoutFocus';
import { validateLoggedSet, validateLoggedWeight, validateSessionDraft } from '../lib/validation';
import { restTimer } from '../lib/restTimer';
import { stopStopwatch } from '../lib/setStopwatch';
import { findNextStep, isWarmupStep, restAppliesAfter } from '../lib/restRules';
import { skippedRest, startedRest } from '../lib/restMutations';
import { useRestMode } from './useRestMode';
import { useLoadBand } from './useLoadBand';
import {
  enqueueSave, enqueueSetEdits,
  isStorageFailure, persistDraftOnly
} from '../lib/workoutRecovery';
import { startRestAfterSetIsDurable } from '../lib/workoutRecoveryActions';
import { newestDraft, whileSaving } from '../lib/savingDraft';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { sessionPayload } from '../lib/workoutOutbox';
import { Modal } from './ui/Modal';
import { WorkoutFooter } from './WorkoutFooter';
import { WorkoutCelebration } from './WorkoutCelebration';
import { WorkoutDetailsModal, hasWorkoutDetails } from './WorkoutDetails';
import { WorkoutDurationModal } from './WorkoutDurationModal';
import { WorkoutTopBar } from './WorkoutTopBar';
import { WorkoutEditor } from './WorkoutEditor';
import { WorkoutRecoveryConflict } from './WorkoutRecoveryConflict';
import { PendingStartBanner } from './PendingStartBanner';
import { useWorkoutOnlineFallback } from './useWorkoutOnlineFallback';
import { useWorkoutRecoverySync } from './useWorkoutRecoverySync';
import { useWorkoutTiming } from './useWorkoutTiming';
import { useWorkoutRest } from './useWorkoutRest';
import { useWorkoutConflictResolution } from './useWorkoutConflictResolution';
import { useWorkoutExerciseList, type PendingExerciseListWrite } from './useWorkoutExerciseList';
import { useWorkoutFinish } from './useWorkoutFinish';
import { WorkoutConfirmModal } from './WorkoutConfirmModal';
import { useFinishPlanUpdate } from './useFinishPlanUpdate';
import { useStopwatchRecovery } from './useStopwatchRecovery';
import { useFinishedSetTimers } from './useFinishedSetTimers';
import { discardWorkout } from './workoutDiscard';
import { useWorkoutDrain } from './useWorkoutDrain';
import { useWorkoutDrainSchedule } from './useWorkoutDrainSchedule';
import { useBackgroundSyncRetry } from '../app/useBackgroundSyncRetry';
import { useAccountWorkoutCallbacks } from './useAccountWorkoutCallbacks';
import { withSessionSystemLoads } from '../lib/workoutSystemLoads';
import { useNotificationSetLogging } from './useNotificationSetLogging';
import type { FinishOptions } from '../lib/optimisticFinish';
import './WorkoutSheet.css';
import './ActiveWorkout.css';

export type WorkoutProps = {
  session: Session; accountId: string; preferences: Preferences; exercises: Exercise[];
  queue: SaveQueue; online: boolean; recovery: WorkoutRecoveryRecord | null;
  onRecoveryChange: (record: WorkoutRecoveryRecord | null) => void;
  onSaved: (s: Session) => void; onClose: () => void; onFinish: (s: Session, options?: FinishOptions) => void; onDiscard: () => void;
  onFinishReview?: (s: Session) => void; onConflict?: (record: WorkoutRecoveryRecord) => void;
  advance?: AdvanceOptions; onCatalogChanged?: () => void | Promise<void>;
  onCatalogNeeded?: () => Promise<void>; continues?: boolean; wrapModal?: boolean;
  isAccountCurrent?: (id: string) => boolean;
  /// Opens an exercise's library details (progress chart and history) over the workout.
  onOpenExercise?: (exerciseId: string) => void;
  /// Offers a "Log set" card/action on the Android workout notification when enabled on this device.
  notificationSetLogging?: boolean;
};

export function Workout({
  session, accountId, preferences, exercises, queue, online: connected, recovery,
  onRecoveryChange: recoveryChanged, onSaved: savedWorkout, onClose, onFinish: finishedWorkout, onDiscard: discardedWorkout,
  onFinishReview: finishReviewCallback, onConflict: conflictCallback, advance,
  onCatalogChanged, onCatalogNeeded, isAccountCurrent, continues = false, wrapModal = true, onOpenExercise,
  notificationSetLogging = false
}: WorkoutProps) {
  const online = connected && !recovery?.pendingStart;
  const { onSaved, onFinish, onDiscard, onRecoveryChange, onFinishReview, onConflict } = useAccountWorkoutCallbacks(accountId, isAccountCurrent,
    { onSaved: savedWorkout, onFinish: finishedWorkout, onDiscard: discardedWorkout, onRecoveryChange: recoveryChanged, onFinishReview: finishReviewCallback, onConflict: conflictCallback });
  const [storedDraft, setDraft] = useState(() => newestDraft(recovery?.sessionId === session.id ? recovery.draft : session));
  const draft = useMemo(() => withSessionSystemLoads(storedDraft), [storedDraft]);
  const restMode = useRestMode(draft.exercises, preferences.restSeconds ?? 90);
  const loadBand = useLoadBand(draft, next => change(next));
  const [picker, setPicker] = useState(false);
  const [pauseHint, setPauseHint] = useState(0);
  const [confirm, setConfirm] = useState<'finish' | 'discard' | 'restore' | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [durationOpen, setDurationOpen] = useState(false);
  const planUpdate = useFinishPlanUpdate(draft, confirm === 'finish', online, async () => { await queue.whenIdle(); await drain(); });
  const [error, setError] = useState('');
  const loadCatalog = () => { void onCatalogNeeded?.().catch(failure => setError(failure instanceof Error ? failure.message : 'Exercises could not be loaded. Try again.')); };
  const [busy, setBusy] = useState(false);
  const [activeIndex, setActiveIndex] = useState(() => initialActiveIndex(session, recovery));
  const [finishIntentAt, setFinishIntentAt] = useState(() => recovery?.operations.find(operation => operation.type === 'finish')?.finishedAt ?? null);
  const [localStatus, setLocalStatus] = useState('');
  const [queueStatus, setQueueStatus] = useState(queue.current);
  const [recoveryConflict, setRecoveryConflict] = useState(recovery?.conflict ?? false);
  useStopwatchRecovery(accountId, session.id, recovery, draft, setLocalStatus);

  const serverSession = useRef(recovery?.serverSession ?? session);
  const revision = useRef(serverSession.current.revision);
  const reportRecovery = useWorkoutRecoverySync({
    accountId, session, preferences, recovery, activeIndex, serverSession, revision,
    onRecoveryChange, setRecoveryConflict, setFinishIntentAt, setDraft, setActiveIndex, setLocalStatus
  });
  const selectExercise = useWorkoutFocus({
    accountId, sessionId: draft.id, draft, online, disabled: Boolean(finishIntentAt) || recoveryConflict,
    setActiveIndex, reportRecovery
  });
  const setToggleGenerations = useRef(new Map<string, number>());
  const written = useFillProvenance(accountId, session.id, recovery, draft);
  const trackRir = useTrackRir();
  const { celebration, afterLog, dismissCelebration } = useAfterLog({
    unit: preferences.unit, advance, onAdvance: index => selectExercise(index)
  });
  const onlineFallback = useWorkoutOnlineFallback({
    sessionId: session.id, accountId, online, queue, preferences, recovery, revision,
    serverSession, onSaved, onRecoveryChange: reportRecovery, setDraft, setBusy, setError, setLocalStatus
  });

  const drain = useWorkoutDrain({
    accountId, sessionId: session.id, online: connected, recoveryConflict, serverSession, revision, onSaved, onFinish,
    onRecoveryChange: reportRecovery, onFinishReview, onConflict, setDraft, setFinishIntentAt, setBusy, setConfirm, setError, setLocalStatus, setRecoveryConflict
  });

  const cancelPendingDrain = useWorkoutDrainSchedule({ online: connected, recovery, queue, drain });
  useBackgroundSyncRetry({
    queue,
    enabled: connected && Boolean(recovery) && !recoveryConflict && Boolean(recovery?.pendingStart || recovery?.operations.length),
    retry: () => queue.push('workout', drain)
  });

  useEffect(() => queue.subscribe(status => {
    setQueueStatus(status);
    if (recovery?.pendingStart && status.state === 'failed') setLocalStatus(status.message);
    if (status.state === 'offline' && (recovery?.pendingStart || recovery?.operations.length))
      setLocalStatus('Saved on this device. Waiting for a connection to sync.');
  }), [queue, recovery?.pendingStart, recovery?.operations.length]);

  const startRefusal = recovery?.pendingStart && queueStatus.state === 'failed' ? queueStatus : null;
  const retryPendingStart = () => { setError(''); setLocalStatus('Retrying sync…'); queue.dismissFailure('workout'); queue.push('workout', drain); };

  async function change(
    next: Session,
    changedSet?: { setId: string; patch: Partial<LoggedSet> },
    restMutation?: RestMutationInput | null,
    restState?: SessionRest | null,
    expectedDraft?: Session
  ): Promise<boolean> {
    if (finishIntentAt) { setError('This workout is finished on this device and is waiting to sync.'); return false; }
    if (onlineFallback.hasPendingFinish()) { setError('Your finish was not confirmed. Finish again before changing anything.'); return false; }
    if (!online && exerciseListChanged(draft, next)) {
      setError('Changing the exercise list needs a connection. Sets and notes still save on this device.');
      return false;
    }
    next = withSessionSystemLoads(next);
    const validationError = validateSessionDraft(next);
    if (expectedDraft && validationError) { setError(validationError); return false; }
    setDraft(next);
    if (validationError) {
      setError(validationError);
      try { reportRecovery(await whileSaving(next, () => persistDraftOnly(accountId, next, { activeIndex }))); }
      catch { setLocalStatus('This unfinished edit could not be saved on the device.'); }
      return false;
    }
    setError('');
    setLocalStatus('Saving on this device…');
    const persist = whileSaving(next, () => changedSet
      ? enqueueSetEdits(accountId, next, { activeIndex }, restMutation, restState, changedSet.setId, expectedDraft)
      : enqueueSave(accountId, next, { activeIndex }));
    try {
      const record = await persist;
      reportRecovery(record);
      setLocalStatus(online ? 'Saved on this device. Syncing…' : 'Saved on this device. Waiting for a connection to sync.');
      return true;
    } catch (failure) {
      if (!(changedSet && expectedDraft) && online && !recoveryConflict && (!recovery || isStorageFailure(failure))) {
        const message = failure instanceof Error ? failure.message : '';
        if (/changed on the server|another device|review both versions/i.test(message)) { setError(message); return false; }
        try {
          const mutationId = crypto.randomUUID();
          queue.push(restMutation ? mutationId : 'workout-without-device-recovery', async () => {
            const saved = await api.saveWorkout(next.id, {
              ...sessionPayload(next, revision.current, mutationId), rest: restMutation ?? undefined
            });
            serverSession.current = saved;
            revision.current = saved.revision;
            onSaved(saved);
            setDraft(current => withServerFlags(current, saved));
            setLocalStatus('Saved to the server. Device recovery is unavailable on this browser.');
          });
          await queue.whenIdle();
          return true;
        } catch (fallbackFailure) {
          setDraft(current => current === next ? draft : current);
          setError(fallbackFailure instanceof Error ? fallbackFailure.message : 'Could not save this workout to the server.');
          return false;
        }
      }
      if (expectedDraft) setDraft(current => current === next ? expectedDraft : current);
      else setDraft(current => current === next ? draft : current);
      setError(failure instanceof Error ? failure.message : 'Could not save this workout on the device.');
      return false;
    }
  }

  async function editSet(
    ei: number,
    si: number,
    patch: Partial<LoggedSet>,
    restMutation?: RestMutationInput | null,
    restState?: SessionRest | null,
    expectedDraft?: Session
  ): Promise<boolean> {
    const exercise = draft.exercises[ei];
    const next = withLoggedSetEdit(loadBand.shown, ei, si, patch, exercises, preferences.unit, trackRir, written.current.filled,
      written.current.copied, undefined, written.current.manual);
    if (!next) return false;
    return change(next, { setId: exercise.sets[si].id, patch }, restMutation, restState, expectedDraft);
  }

  function saveExerciseNote(sessionExerciseId: string, note: string) {
    const exercises = draft.exercises.map(exercise => exercise.id === sessionExerciseId ? { ...exercise, note } : exercise);
    return change({ ...draft, exercises }, undefined, undefined, undefined, draft);
  }

  async function applyWeightSettings(exerciseId: string, settings: ExerciseLoadSettings) {
    if (isAccountCurrent && !isAccountCurrent(accountId)) return;
    const grid = { stepKg: settings.loadStepKg, availableLoadsKg: settings.availableLoadsKg };
    // Written onto the draft, so every control and a restored draft step against it too.
    const next = aimedAtNewWeights(withLoadGrid(loadBand.shown, exerciseId, grid), new Set([exerciseId]));
    if (next !== loadBand.shown) await change(next);
    await onCatalogChanged?.();
  }

  /// Moves untouched sets onto the weights their exercise has now; a typed or logged set is left alone.
  function aimedAtNewWeights(base: Session, exerciseIds: ReadonlySet<string>): Session {
    return base.exercises.reduce((current, exercise, index) => exercise.exerciseId && exerciseIds.has(exercise.exerciseId)
      ? withLiveAdjustment(current, index, null, exerciseLoadGrid(exercise, exercises, preferences.unit), trackRir,
        written.current.filled, written.current.copied, false, written.current.manual)
      : current, base);
  }

  useLoadGridChanges(draft, !finishIntentAt && !recoveryConflict, exerciseIds => {
    const next = aimedAtNewWeights(loadBand.shown, exerciseIds);
    if (next !== loadBand.shown) void change(next);
  });

  async function toggle(ei: number, si: number, expectedDraft?: Session) {
    // Logging a set while the clock is stopped would count work that the elapsed time excludes.
    // The refusal is shown by the set row and the paused pill, not by a message.
    if (draft.pausedAt && !draft.exercises[ei].sets[si].done) {
      setPauseHint(count => count + 1);
      return false;
    }
    const stored = draft.exercises[ei].sets[si];
    if (expectedDraft && (stored.done || !isAccountCurrent?.(accountId))) return false;
    const outOfOrder = stored.done ? null : setOrderProblem(draft.exercises[ei], si);
    if (outOfOrder) { setError(outOfOrder); return false; }
    const timed = (stored.done ? null : stopStopwatch(stored.id)) || null;
    const set = timed === null ? stored : { ...stored, durationSeconds: timed };
    if (!set.done) {
      const validationError = validateLoggedSet({ ...set, done: true });
      if (validationError) {
        if (validationError !== 'A completed set needs its reps or time.') {
          setError(validationError);
          if (validateLoggedWeight(set.weightKg)) document.getElementsByName(`weight-${draft.exercises[ei].id}-${si}`)[0]?.focus();
        }
        return false;
      }
    }
    setError('');
    const setGeneration = setToggleGenerations.current;
    const generation = (setGeneration.get(set.id) ?? 0) + 1;
    setGeneration.set(set.id, generation);
    const exercise = draft.exercises[ei];
    const plan = exercise.prescription[si];
    const restSeconds = restMode.secondsAfter(exercise, si);
    const nextStep = findNextStep(draft.exercises, ei, si);
    const shouldRest = !set.done && restSeconds > 0 && !draft.pausedAt && restAppliesAfter({ exercise, setIndex: si, set, prescription: plan }, nextStep, isUnplannedWorkout(draft));
    const logging = !set.done;

    let restMutation: RestMutationInput | null = null;
    let restState: SessionRest | null = null;
    let plannedGen: string | undefined;

    if (shouldRest) {
      const started = startedRest(restSeconds, revision.current);
      plannedGen = started.generation;
      restMutation = started.mutation;
      restState = started.state;
    }

    // A warm-up that starts no rest leaves a running one alone. A working set that starts none (an
    // immediate superset handoff) ends it, and the server hears so: a skip kept on this device
    // alone is undone when the server's still-running rest is read back.
    const replacesRest = logging && !shouldRest && !isWarmupStep({ exercise, setIndex: si, set, prescription: plan });
    if (replacesRest && restTimer.remainingMs > 0) restMutation = skippedRest(revision.current);

    const patch: Partial<LoggedSet> = timed === null ? { done: !set.done } : { done: true, durationSeconds: timed };
    const persist = () => editSet(ei, si, patch, restMutation, restState, expectedDraft);
    let saved: boolean;
    if (shouldRest) {
      restTimer.primeSound();
      saved = await startRestAfterSetIsDurable(persist, () => {
        if (setGeneration.get(set.id) === generation) restTimer.start(restSeconds, plannedGen);
      });
    } else {
      saved = await persist();
      // An early completion replaces the previous rest too: an immediate handoff
      // must not leave an older countdown running over the superset partner.
      if (replacesRest && saved && setGeneration.get(set.id) === generation) restTimer.skip();
    }
    if (logging && saved && setGeneration.get(set.id) === generation) {
      if (afterLog(draft, ei, si, patch) === null) selectExercise(ei);
    }
    return saved;
  }

  const { togglePause, adjustDuration } = useWorkoutTiming({
    accountId, draft, online, busy, finishIntentAt, recoveryConflict, recovery,
    onlineFallback, setDraft, reportRecovery, setBusy, setError, setLocalStatus
  });

  const { finish, requestFinish } = useWorkoutFinish({
    accountId, draft, activeIndex, online, queue, recovery, recoveryConflict, planUpdate, onlineFallback, drain,
    cancelPendingDrain, onFinish, onRecoveryChange: reportRecovery, setBusy, setConfirm, setError, setFinishIntentAt, setLocalStatus
  });

  useFinishedSetTimers(draft, change, draft.active && !finishIntentAt && !busy && !recoveryConflict);

  const exerciseListRetry = useRef<PendingExerciseListWrite | null>(null);
  const { swapExercise, restoreExercise, restoreWorkout } = useWorkoutExerciseList({
    accountId, draft, online, finishIntentAt, queue, revision, serverSession, retry: exerciseListRetry, drain, setDraft, onSaved, onRecoveryChange: reportRecovery, setBusy, setError
  });

  const discard = () => discardWorkout({ accountId, sessionId: draft.id, connected, recovery, queue, cancelPendingDrain,
    onRecoveryChange: reportRecovery, onDiscard, setBusy, setConfirm, setError });

  function removeExercise(ei: number) {
    const remaining = draft.exercises.filter((_, i) => i !== ei);
    // change() refuses an exercise-list edit offline or once finishing, so the open tab must stay put then.
    const accepted = online && !finishIntentAt && !onlineFallback.hasPendingFinish();
    void change({ ...draft, exercises: remaining });
    if (accepted && activeIndex >= remaining.length) selectExercise(indexAfterRemoval(activeIndex, remaining.length));
  }

  const paused = Boolean(draft.pausedAt);
  const done = completedSets(draft).length;
  const unit = preferences.unit;

  // The open exercise stays open when the order changes. A reorder is an exercise-list change, so
  // offline it is refused by change() and the open exercise must not move either.
  function moveExercise(from: number, to: number) {
    const next = withExerciseMoved(draft, from, to);
    if (next === draft) return;
    const accepted = online && !finishIntentAt && !onlineFallback.hasPendingFinish();
    void change(next);
    if (accepted) selectExercise(indexAfterMove(activeIndex, from, to));
  }

  const resolveConflict = useWorkoutConflictResolution({
    accountId, online, recovery, revision, serverSession,
    setDraft, setFinishIntentAt, setRecoveryConflict, setError, onRecoveryChange: reportRecovery, onClose
  });

  const currentExercise = draft.exercises[activeIndex] ?? draft.exercises[0];
  const planned = plannedSets(draft);
  const canFinish = !paused && !finishIntentAt && !recoveryConflict && done > 0 && (isUnplannedWorkout(draft) || done >= planned);
  const defaultRestSeconds = currentExercise ? restMode.exerciseSeconds(currentExercise) : restMode.accountDefault;

  const { rest, handleRestMutate } = useWorkoutRest({
    accountId, draft, revision, paused, finishIntentAt, recoveryConflict, recovery, defaultRestSeconds, onRecoveryChange: reportRecovery,
    onError: setError,
    saveDirect: async mutation => {
      if (!online) throw new Error('Reconnect to share this rest change with your other devices.');
      const mutationId = crypto.randomUUID();
      queue.push(mutationId, async () => {
        const saved = await api.mutateWorkoutRest(draft.id, {
          ...mutation, revision: revision.current, mutationId,
          expectedGeneration: serverSession.current.rest?.generation ?? null
        });
        serverSession.current = saved;
        revision.current = saved.revision;
        onSaved(saved);
      });
      await queue.whenIdle();
    }
  });
  const nextUp = nextUpSet(draft, activeIndex, unit);
  const nextUpLine = nextUp && `${nextUp.name} · ${nextUp.detail}`;
  // The Android notification shows the next set once the phone is unlocked.
  useEffect(() => { restTimer.setNextUp(draft.id, nextUpLine); }, [draft.id, nextUpLine]);
  useNotificationSetLogging({
    enabled: Boolean(recovery) && notificationSetLogging && !busy && !finishIntentAt && !recoveryConflict && !confirm,
    draft, exerciseIndex: activeIndex, unit, trackRir,
    log: (ei, si) => toggle(ei, si, storedDraft)
  });

  const content = (
    <>
      <WorkoutTopBar
        name={draft.name}
        syncMessage={finishIntentAt
          ? `Finished on this device at ${new Date(finishIntentAt).toLocaleTimeString()}. ${online ? 'Waiting to sync.' : 'Reconnect to save it.'}`
          : localStatus || (recovery?.pendingStart ? 'Saved on this device. Waiting to sync.' : '')}
        online={online}
        discardDisabled={busy || !connected}
        finishDisabled={busy || Boolean(finishIntentAt) || recoveryConflict}
        hasDetails={hasWorkoutDetails(draft)}
        canRestore={Boolean(draft.templateId)}
        restoreDisabled={busy || !online || Boolean(finishIntentAt) || recoveryConflict}
        onRestore={() => setConfirm('restore')}
        onFinish={requestFinish}
        onDetails={() => setDetailsOpen(true)}
        onDiscard={() => setConfirm('discard')}
        session={draft}
        finishedAt={finishIntentAt}
        done={done}
        planned={planned}
        exerciseSets={exerciseSetCounts(draft)}
        paused={paused}
        pauseHint={pauseHint}
        pauseDisabled={busy || Boolean(finishIntentAt) || recoveryConflict}
        rest={rest}
        nextUp={nextUp}
        restDisabled={busy || Boolean(finishIntentAt) || recoveryConflict || paused}
        onRestMutate={handleRestMutate}
        onClose={onClose}
        onTogglePause={() => void togglePause()}
        onAdjustDuration={() => setDurationOpen(true)}
        {...restMode.topBarProps}
        restModeSeconds={restMode.rangeSeconds(currentExercise)}
        {...loadBand.topBarProps}
      />

      <WorkoutCelebration celebration={celebration} onDismiss={dismissCelebration} />

      {recoveryConflict && recovery && <WorkoutRecoveryConflict recovery={recovery} online={online} onResolve={choice => void resolveConflict(choice)} />}
      {startRefusal && <PendingStartBanner session={draft} unit={unit} status={startRefusal.status} message={startRefusal.message}
        online={connected} busy={busy} onRetry={retryPendingStart} />}

      <WorkoutEditor draft={loadBand.shown} unit={unit} exercises={exercises} activeIndex={activeIndex} online={online}
        finishIntentAt={finishIntentAt} recoveryConflict={recoveryConflict}
        picker={picker} onPicker={open => { setPicker(open); if (open) loadCatalog(); }}
        onAddExercise={() => online && !finishIntentAt ? (setPicker(true), loadCatalog()) : setError('Connect before adding an exercise.')}
        onChange={change} onSaveExerciseNote={saveExerciseNote} onEditSet={editSet} onToggleSet={toggle} onSelectExercise={selectExercise} onMoveExercise={moveExercise}
        onSwap={swapExercise} onRestore={restoreExercise} onRemoveExercise={removeExercise} onWeightSettingsSaved={applyWeightSettings} onCatalogNeeded={onCatalogNeeded}
        onOpenExercise={onOpenExercise} restMode={restMode.mode} defaultRestSeconds={preferences.restSeconds ?? 90} />

      <WorkoutFooter error={error} busy={busy || Boolean(finishIntentAt) || recoveryConflict}
        canFinish={canFinish} setsLeft={done < planned} onFinish={requestFinish} rest={rest} paused={paused} nextUp={nextUp} exerciseId={currentExercise?.id ?? null}
        onOpenExercise={id => selectExercise(draft.exercises.findIndex(exercise => exercise.id === id))} onRestMutate={handleRestMutate} />

      {detailsOpen && <WorkoutDetailsModal draft={draft} unit={unit} onClose={() => setDetailsOpen(false)} />}
      {durationOpen && <WorkoutDurationModal session={draft} busy={busy} onSave={adjustDuration} onClose={() => setDurationOpen(false)} />}

      {confirm && (
        <WorkoutConfirmModal
          confirm={confirm}
          session={draft}
          unit={preferences.unit}
          done={done}
          unlogged={plannedSets(draft) - done}
          busy={busy}
          discardDisabled={busy || !connected}
          planUpdate={planUpdate}
          unplanned={isUnplannedWorkout(draft)}
          restoreIncludesRemovedExercises={draft.restoreIncludesRemovedExercises}
          onClose={() => setConfirm(null)}
          onFinish={() => void finish()}
          onRequestDiscard={() => setConfirm('discard')}
          onDiscard={() => void discard()}
          onRestore={() => { setConfirm(null); void restoreWorkout(); }}
        />
      )}
    </>
  );

  if (!wrapModal) return content;

  return (
    <Modal title={draft.name} onClose={onClose} wide headless animateExit className={continues ? 'workout-sheet workout-sheet-continued' : 'workout-sheet'}>
      {content}
    </Modal>
  );
}
