import { Fragment, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChartLine,
  Check,
  ClipboardList,
  Disc3,
  Link2,
  Plus,
  RotateCcw,
  Timer,
  Trash2,
  Weight
} from 'lucide-react';
import type {
  Exercise,
  LoggedSet,
  Preferences,
  Session,
  SessionExercise
} from '../types';
import { useActiveExerciseLoads } from './useActiveExerciseLoads';
import { exerciseRestLabel, formatRest } from '../lib/training';
import { showExerciseWeight } from '../lib/weightBasis';
import { ProgressionChangeBadge } from './ProgressionChangeBadge';
import { MuscleFill } from './MuscleFill';
import { lineThumbMuscle } from '../lib/muscleThumbTarget';
import { WorkoutSupersetControl, WorkoutSupersetDialog } from './WorkoutSupersetDialog';
import { earlierPendingSet, isUnplannedWorkout, setNumberLabel, setOrderProblem, withSetAdded } from '../lib/workoutDraft';
import { allowedSetTypes, type withSetType } from '../lib/workoutSetTypes';
import { withSetRemovedAndReaim, withSetRestoredAndReaim, withSetTypeAndReaim } from '../lib/setListEdits';
import type { FillProvenance } from '../lib/fillProvenance';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { WorkoutExerciseNote } from './WorkoutExerciseNote';
import { Modal } from './ui/Modal';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { ExerciseLibrary } from './Exercises';
import { WorkoutSetRow } from './WorkoutSetRow';
import { WorkoutRemovedSet } from './WorkoutRemovedSet';
import { useRemovedSets } from './useRemovedSets';
import { WorkoutWarmupButton } from './WorkoutWarmupButton';
import { WorkoutUpNext } from './WorkoutUpNext';
import { WorkoutExerciseRestDialog } from './WorkoutExerciseRestDialog';
import { warmupOffer, withWarmups } from '../lib/workoutWarmups';
import { DemoLink } from './ui/DemoLink';
import { isTimedExercise } from '../lib/setDuration';
import { useTrackRir } from '../lib/trackRir';
import { loadAdjustable, type ExerciseLoadSettings as WeightSettings } from '../lib/exerciseLoads';
import { ExerciseLoadSettings } from './ExerciseLoadSettings';
import { WorkoutTargetsModal } from './WorkoutTargetsModal';
import { canEnterPerSide } from '../lib/equipmentGroups';
import { GymAvailabilityBadge } from './GymAvailabilityBadge';
import { fixedLoadNote, loadColumnLabel, loadEntryFor } from '../lib/resistanceVariant';
import { exerciseRestSeconds, withExerciseRestSeconds } from '../lib/restRules';
import type { RestMode } from '../lib/restRange';
import { loadsPlates } from '../lib/plateMath';
import { LoadRuleEditorSkeleton } from './LoadRuleEditorSkeleton';
import './WorkoutLogger.css';

const PlateCalculator = lazy(() => import('./PlateCalculator').then(module => ({ default: module.PlateCalculator })));

export function WorkoutActiveExercise({
  exercise,
  index,
  unit,
  draft,
  exercises,
  change,
  onSaveExerciseNote,
  editSet,
  toggle,
  onSwap,
  onRestore,
  onRemoveExercise,
  onWeightSettingsSaved,
  onCatalogNeeded,
  onOpenExercise,
  restMode = 'balanced', defaultRestSeconds = 90, provenance
}: {
  exercise: SessionExercise;
  index: number;
  unit: Preferences['unit'];
  draft: Session;
  exercises: Exercise[];
  change: (s: Session) => void;
  onSaveExerciseNote: (sessionExerciseId: string, note: string) => Promise<boolean>;
  editSet: (ei: number, si: number, patch: Partial<LoggedSet>) => void;
  toggle: (ei: number, si: number) => void | boolean | Promise<void | boolean>;
  onSwap: (sessionExerciseId: string, replacementExerciseId: string | null, replacementName: string) => Promise<void>;
  onRestore?: (sessionExerciseId: string) => Promise<void>;
  onRemoveExercise: (index: number) => void;
  onWeightSettingsSaved?: (exerciseId: string, settings: WeightSettings) => void | Promise<void>;
  onCatalogNeeded?: () => Promise<void>;
  /// Opens the library details (progress chart, records, history) over the workout.
  onOpenExercise?: (exerciseId: string) => void;
  restMode?: RestMode;
  defaultRestSeconds?: number;
  provenance?: { current: FillProvenance };
}) {
  const trackRir = useTrackRir();
  const [swapOpen, setSwapOpen] = useState(false);
  const [weightsOpen, setWeightsOpen] = useState(false);
  const [platesOpen, setPlatesOpen] = useState(false);
  const [restTimerOpen, setRestTimerOpen] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [blockedSetId, setBlockedSetId] = useState<string | null>(null);
  // Set once a library read has answered, so an exercise the library no longer lists (an archived
  // custom one still in a saved plan) reads as missing rather than as still loading.
  const [catalogAnswered, setCatalogAnswered] = useState(false);
  const loadCatalog = () => {
    setCatalogError('');
    if (!onCatalogNeeded) { setCatalogAnswered(true); return; }
    void onCatalogNeeded().then(() => setCatalogAnswered(true))
      .catch(failure => setCatalogError(failure instanceof Error ? failure.message : 'Exercises could not be loaded.'));
  };
  const [showTargets, setShowTargets] = useState(false);
  const [supersetOpen, setSupersetOpen] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const actionToolbar = useRef<HTMLDivElement>(null);
  const restoreWeightFocus = useRef(false);
  const supersetControl = useRef<HTMLButtonElement>(null);
  const restoreSupersetFocus = useRef(false);

  useEffect(() => {
    if (weightsOpen || !restoreWeightFocus.current) return;
    // Wait for the nested dialog to unmount before focusing the underlying workout.
    actionToolbar.current?.querySelector<HTMLButtonElement>('.ui-menu-trigger')?.focus();
    restoreWeightFocus.current = false;
  }, [weightsOpen]);

  function closeWeights() {
    restoreWeightFocus.current = true;
    setWeightsOpen(false);
  }

  useEffect(() => {
    if (supersetOpen || !restoreSupersetFocus.current) return;
    const trigger = supersetControl.current ?? actionToolbar.current?.querySelector<HTMLButtonElement>('.ui-menu-trigger');
    trigger?.focus();
    restoreSupersetFocus.current = false;
  }, [supersetOpen]);

  function closeSuperset() {
    restoreSupersetFocus.current = true;
    setSupersetOpen(false);
  }

  const removedSets = useRemovedSets(draft, index, change, (currentDraft, removed) =>
    withSetRestoredAndReaim(currentDraft, removed, exercises, unit, trackRir, provenance?.current));

  const prescription = exercise.prescription;
  const loadEntry = loadEntryFor(exercise);
  const fixedLoad = fixedLoadNote(loadEntry);
  const loadNote = loadEntry === 'assistance'
    ? 'Assistance takes weight off you, so a higher number is an easier set.'
    : fixedLoad;

  function removeSet(setIndex: number) {
    const removal = withSetRemovedAndReaim(draft, index, setIndex, exercises, unit, trackRir, provenance?.current);
    if (!removal) return;
    // Measured before the change, so the placeholder takes exactly the row's height.
    const row = document.querySelector<HTMLElement>(`[data-set-id="${CSS.escape(exercise.sets[setIndex].id)}"]`);
    const height = row?.getBoundingClientRect().height ?? 56;
    change(removal.next);
    // Named as the row showed it, so a warm-up reads W1 rather than its position.
    removedSets.hold(exercise, removal.removed, setNumberLabel(exercise, setIndex).label, height);
  }

  // The library already ranks the program's alternatives and similar movements first, so it is
  // the whole swap picker.
  useEffect(() => {
    if (swapOpen) loadCatalog();
  }, [swapOpen]);

  const lastSourceDate = exercise.sets.find(set => set.suggestion?.sourceDate)?.suggestion?.sourceDate ?? null;
  const workingSets = exercise.sets.filter(s => !s.warmup);
  const hasCompletedSets = exercise.sets.some(s => s.done);
  // The figure fills with working sets; an all-warm-up exercise counts its warm-ups, as its tab does.
  const counted = workingSets.length ? workingSets : exercise.sets;
  const libraryExercise = exercises.find(item => item.id === exercise.exerciseId);
  const { resolvedLoads, useSaved, rememberSavedLoads } = useActiveExerciseLoads(exercise, exercises, libraryExercise, unit);
  const rowExercise = useMemo(() => ({ id: exercise.id, name: exercise.name, loadModel: exercise.loadModel,
    trackingMode: exercise.trackingMode, weightBasis: exercise.weightBasis }),
  [exercise.id, exercise.name, exercise.loadModel, exercise.trackingMode, exercise.weightBasis]);
  const openWeights = () => { setWeightsOpen(true); loadCatalog(); };
  const canSetWeights = Boolean(exercise.exerciseId) && loadAdjustable(exercise);
  const liveActions = useRef({ editSet, toggle, removeSet, change, draft, index, openWeights, exercises, unit, trackRir, provenance });
  liveActions.current = { editSet, toggle, removeSet, change, draft, index, openWeights, exercises, unit, trackRir, provenance };
  const rowActions = useMemo(() => ({
    openWeights: () => liveActions.current.openWeights(),
    editSet: (...args: Parameters<typeof editSet>) => liveActions.current.editSet(...args),
    toggle: (ei: number, si: number) => {
      const current = liveActions.current;
      const attempted = current.draft.exercises[ei];
      const set = attempted.sets[si];
      if (!current.draft.pausedAt && !set.done && setOrderProblem(attempted, si)) {
        setBlockedSetId(set.id);
        return false;
      }
      setBlockedSetId(null);
      return current.toggle(ei, si);
    },
    onRemoveSet: (si: number) => liveActions.current.removeSet(si),
    onSetType: (si: number, type: Parameters<typeof withSetType>[3]) => {
      const current = liveActions.current;
      current.change(withSetTypeAndReaim(current.draft, current.index, si, type, current.exercises, current.unit, current.trackRir, current.provenance?.current));
    }
  }), []);
  const unplanned = isUnplannedWorkout(draft);
  const warmupDraft = useSaved && resolvedLoads
    ? { ...draft, exercises: draft.exercises.map((item, i) => i === index
      ? { ...item, loadStepKg: resolvedLoads.loadStepKg, availableLoadsKg: resolvedLoads.availableLoadsKg } : item) }
    : draft;
  const warmups = unplanned ? null : warmupOffer(warmupDraft, index, exercises, unit);
  const restSeconds = exerciseRestSeconds(exercise, defaultRestSeconds, restMode);
  const nextUnloggedWorkingIndex = workingSets.findIndex(s => !s.done);
  // The row the lifter is on: the first set, warm-up or working, still to log.
  const nextSetIndex = exercise.sets.findIndex(s => !s.done);
  const currentSetDisplay = nextUnloggedWorkingIndex >= 0
    ? `Set ${nextUnloggedWorkingIndex + 1} of ${workingSets.length || exercise.sets.length}`
    : 'All sets completed';


  return (
    <section className="workout-active-exercise">
      <div className="workout-active-header">
        <div className="workout-active-title-group">
          <h2 className={exercise.name.length > 26 ? 'long' : undefined}>{exercise.name}</h2>
          <div className="workout-active-meta">
            {currentSetDisplay && <span className={`workout-set-progress ${nextUnloggedWorkingIndex < 0 ? 'complete' : ''}`.trim()}>
              {nextUnloggedWorkingIndex < 0 && <Check size={15} strokeWidth={3} aria-hidden="true" />}{currentSetDisplay}
            </span>}
            <ProgressionChangeBadge exercise={exercise} unit={unit} />
            {exercise.isReplacement && (
              <span className="tiny-label">Swapped · {exercise.originalName}</span>
            )}
            {!exercise.exerciseId && <span className="tiny-label warn">Not in library</span>}
            <GymAvailabilityBadge exerciseId={exercise.exerciseId} compact />
          </div>
          {exercise.progression?.lastE1rmKg != null && (
            <p className="workout-last-time">
              Last time: e1RM {showExerciseWeight(exercise.progression.lastE1rmKg, unit, exercise)}
              {lastSourceDate && ` · ${new Date(lastSourceDate.length === 10 ? `${lastSourceDate}T00:00` : lastSourceDate).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`}
            </p>
          )}
        </div>

        <MuscleFill className="workout-active-figure" muscle={lineThumbMuscle(exercise.name, libraryExercise)} progress={counted.length ? counted.filter(s => s.done).length / counted.length : 0} />
      </div>

      {exercise.sequenceGroup && <WorkoutSupersetControl ref={supersetControl} exercise={exercise} exercises={draft.exercises}
        onOpen={() => setSupersetOpen(true)} />}

      <div ref={actionToolbar} className="workout-action-pills" role="toolbar" aria-label="Exercise actions" data-swipe-ignore="">
        <Button variant="tertiary" className="action-pill workout-exercise-rest" aria-label={`Edit rest timer for ${exercise.name}`}
          title="Rest between sets" aria-haspopup="dialog" onClick={() => setRestTimerOpen(true)}>
          <Timer size={15} aria-hidden="true" />
          {/* A narrow phone drops the first word: the clock beside a time already says it. */}
          <span>{restSeconds > 0 && <span className="rest-word">Rest </span>}{restSeconds > 0 ? formatRest(restSeconds) : exerciseRestLabel(restSeconds)}</span>
        </Button>

        {!unplanned && <Button
          variant="tertiary"
          className="action-pill"
          aria-haspopup="dialog"
          onClick={() => setShowTargets(true)}
        >
          <ClipboardList size={15} />
          <span>Targets</span>
        </Button>}

        {/* Only a library exercise has progress to show; a name typed mid-workout has none yet. */}
        {exercise.exerciseId && onOpenExercise && (
          <Button
            variant="tertiary"
            className="action-pill"
            aria-haspopup="dialog"
            aria-label={`${exercise.name} progress and history`}
            onClick={() => onOpenExercise(exercise.exerciseId!)}
          >
            <ChartLine size={15} />
            <span>Progress</span>
          </Button>
        )}

        <DemoLink url={exercise.demoUrl} exerciseName={exercise.name} />

        {exercise.canRestore && (
          <Button
            variant="tertiary"
            className="action-pill"
            aria-label={`Restore default for ${exercise.name}`}
            onClick={() => void onRestore?.(exercise.id)}
          >
            <RotateCcw size={15} />
            <span>Restore default</span>
          </Button>
        )}

        {/* Swap lives in the menu so the pill row never reflows when the first set is logged; it is
            offered only before a set is logged, and says so once one has been. */}
        <MenuButton label={`Actions for ${exercise.name}`} variant="tertiary">
          <MenuItem disabled={hasCompletedSets} hint={hasCompletedSets ? 'Only before logging a set' : undefined} onClick={() => setSwapOpen(true)}>
            <ArrowLeftRight /> Swap exercise
          </MenuItem>
          {!exercise.sequenceGroup && draft.exercises.length > 1 && <MenuItem onClick={() => setSupersetOpen(true)}>
            <Link2 /> Link superset
          </MenuItem>}
          {loadsPlates(libraryExercise?.equipment, exercise.name) && <MenuItem onClick={() => setPlatesOpen(true)}>
            <Disc3 /> Plate calculator
          </MenuItem>}
          {canSetWeights && <MenuItem onClick={openWeights}>
            <Weight /> Weight settings
          </MenuItem>}
          {exercise.sourceTemplateExerciseId && !exercise.canRestore && <MenuItem onClick={() => void onRestore?.(exercise.id)}>
            <RotateCcw /> Restore default
          </MenuItem>}
          <MenuItem destructive onClick={() => setConfirmRemove(true)}>
            <Trash2 /> Remove exercise
          </MenuItem>
        </MenuButton>
      </div>

      {supersetOpen && (
        <WorkoutSupersetDialog exercise={exercise} draft={draft} change={change} onClose={closeSuperset} />
      )}

      {showTargets && (
        <WorkoutTargetsModal exercise={exercise} unit={unit} trackRir={trackRir}
          onClose={() => setShowTargets(false)} />
      )}

      {loadNote && <p className="workout-load-hint">{loadNote}</p>}
      <div className={`workout-set-table-container ${trackRir ? '' : 'no-rir'} ${isTimedExercise(exercise) ? 'timed' : ''}`.trim()}>
        <div className="workout-set-table-head">
          <span className="col-set">Set</span>
          <span className="col-target">Target</span>
          <span className="col-load" title={fixedLoad ?? (exercise.weightBasis === 'per_side' ? 'Weight of one dumbbell or one side' : 'Total weight')}>{loadColumnLabel(loadEntry, unit, exercise)}</span>
          {isTimedExercise(exercise) ? (
            <span className="col-reps col-time">Time</span>
          ) : (
            <>
              <span className="col-reps">{trackRir ? 'Reps / RIR' : 'Reps'}</span>
            </>
          )}
          <span className="col-log">Done</span>
          <span className="col-del" />
        </div>

        <div className="workout-set-rows">
          {removedSets.after(null).map(placeholder => <WorkoutRemovedSet key={placeholder.key} placeholder={placeholder} onUndo={removedSets.undo} onDismiss={removedSets.dismiss} />)}
          {exercise.sets.map((set, si) => {
            const plan = prescription[si] ?? prescription.at(-1);
            const orderProblem = set.id === blockedSetId && !set.done ? setOrderProblem(exercise, si) : null;
            return (
              <Fragment key={set.id}>
              <WorkoutSetRow
                set={set}
                si={si}
                ei={index}
                exercise={rowExercise}
                {...setNumberLabel(exercise, si)}
                waiting={!set.done && earlierPendingSet(exercise, si) >= 0}
                removable={exercise.sets.length > 1}
                plan={plan}
                unplanned={unplanned}
                current={si === nextSetIndex}
                unit={unit}
                loadStepKg={resolvedLoads?.loadStepKg}
                availableLoadsKg={resolvedLoads?.availableLoadsKg}
                onWeightSettings={canSetWeights ? rowActions.openWeights : undefined}
                editSet={rowActions.editSet}
                toggle={rowActions.toggle}
                paused={Boolean(draft.pausedAt)}
                setTypes={allowedSetTypes(exercise, si)}
                onSetType={rowActions.onSetType}
                onRemoveSet={rowActions.onRemoveSet}
              />
              {orderProblem && <div className="workout-set-order-feedback"><CardFeedback tone="warning" message={orderProblem} /></div>}
              {removedSets.after(set.id).map(placeholder => <WorkoutRemovedSet key={placeholder.key} placeholder={placeholder} onUndo={removedSets.undo} onDismiss={removedSets.dismiss} />)}
              </Fragment>
            );
          })}
          {removedSets.orphaned(exercise).map(placeholder => <WorkoutRemovedSet key={placeholder.key} placeholder={placeholder} onUndo={removedSets.undo} onDismiss={removedSets.dismiss} />)}
        </div>

        <div className="workout-set-table-footer">
          <div className="workout-set-table-actions">
            <Button
              variant="tertiary"
              className="add-set-btn"
              disabled={exercise.sets.length >= 24}
              onClick={() => change(withSetAdded(draft, index))}
            >
              <Plus size={16} />
              Add set
            </Button>
            {warmups && <WorkoutWarmupButton exercise={exercise} offer={warmups} unit={unit}
              catalogReady={Boolean(libraryExercise) || !exercise.exerciseId} loadCatalog={onCatalogNeeded}
              onApply={steps => change(withWarmups(draft, index, steps))} />}
          </div>
        </div>
      </div>

      <WorkoutExerciseNote key={exercise.exerciseId} id={exercise.id} note={exercise.note} startNote={exercise.startNote}
        onSave={note => onSaveExerciseNote(exercise.id, note)} />

      <WorkoutUpNext draft={draft} index={index} />

      {confirmRemove && (
        <Modal title={`Remove ${exercise.name}?`} onClose={() => setConfirmRemove(false)}>
          <div className="modal-body">
            <p>
              {hasCompletedSets
                ? `The ${exercise.sets.filter(s => s.done).length === 1 ? 'set' : 'sets'} you logged for it in this workout will be removed too.`
                : 'It will be taken out of this workout only; the saved routine stays as it is.'}
            </p>
          </div>
          <div className="modal-actions">
            <Button onClick={() => setConfirmRemove(false)}>Keep exercise</Button>
            <Button variant="destructive" onClick={() => { setConfirmRemove(false); onRemoveExercise(index); }}>
              Remove exercise
            </Button>
          </div>
        </Modal>
      )}

      {weightsOpen && (
        <Modal title={`${exercise.name} weights`} onClose={closeWeights}>
          <div className="modal-body">
            {libraryExercise ? <ExerciseLoadSettings exerciseId={libraryExercise.id} unit={unit}
              perSide={canEnterPerSide(libraryExercise)} onClose={closeWeights} onChanged={settings => {
                rememberSavedLoads(libraryExercise.id, settings);
                return onWeightSettingsSaved?.(libraryExercise.id, settings);
              }} /> : catalogError
              ? <CardFeedback message={catalogError} action={{ label: 'Retry', onClick: loadCatalog }} />
              : catalogAnswered ? <p role="status">This exercise is no longer in your library, so its weights cannot be changed here.</p>
                : <LoadRuleEditorSkeleton />}
          </div>
        </Modal>
      )}

      {platesOpen && (
        <Suspense fallback={null}>
          <PlateCalculator unit={unit} equipment={libraryExercise?.equipment}
            initialKg={exercise.sets[nextSetIndex]?.weightKg ?? null}
            onApply={nextSetIndex >= 0 ? kg => editSet(index, nextSetIndex, { weightKg: kg }) : undefined}
            onClose={() => setPlatesOpen(false)} />
        </Suspense>
      )}

      {restTimerOpen && (
        <WorkoutExerciseRestDialog name={exercise.name} seconds={restSeconds} canUpdateProgram={Boolean(draft.programId)}
          onClose={() => setRestTimerOpen(false)}
          onChange={seconds => change({
            ...draft,
            exercises: draft.exercises.map((item, i) => i === index ? withExerciseRestSeconds(item, seconds) : item)
          })} />
      )}

      {swapOpen && (
        <Modal wide title={`Swap ${exercise.name}`} onClose={() => setSwapOpen(false)}>
          <div className="modal-body">
            {catalogError && <CardFeedback message={catalogError} action={{ label: 'Retry exercises', onClick: loadCatalog }} />}
            <p className="source">
              The sets, reps and targets stay. You can swap only before logging a set.
            </p>
            <ExerciseLibrary
              exercises={exercises}
              action="swap"
              currentExerciseId={exercise.exerciseId}
              preferredNames={exercise.substitutions}
              onSelect={id => {
                const chosen = exercises.find(item => item.id === id);
                if (chosen)
                  void onSwap(exercise.id, chosen.id, chosen.name).then(() => setSwapOpen(false));
              }}
            />
          </div>
        </Modal>
      )}
    </section>
  );
}
