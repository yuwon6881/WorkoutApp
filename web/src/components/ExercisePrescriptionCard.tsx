import { useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowLeftRight, ArrowUp, Link2, NotebookPen, Plus, RotateCcw, Timer, Trash2, Unlink2 } from 'lucide-react';
import type { CustomExerciseCreated, DraftExercise, Exercise } from '../types';
import { restOptions } from '../lib/training';
import { customAsExercise, draftExerciseName, isPlaceholderName, selectDraftExercise } from '../lib/draftExerciseSwap';
import { lineThumbMuscle } from '../lib/muscleThumbTarget';
import { plannedRestSeconds } from '../lib/setSummary';
import { isExerciseEmpty } from '../lib/programDraftWeeks';
import { getSupersetGroup } from '../lib/supersets';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { DemoLink } from './ui/DemoLink';
import { TextAreaField } from './ui/Field';
import { LiftLoader } from './ui/LiftLoader';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';
import { CustomExerciseModal } from './CustomExerciseModal';
import { ExerciseFold } from './ExerciseFold';
import { ExerciseLibrary } from './Exercises';
import { ExerciseSetGrid } from './ExerciseSetGrid';
import { GymAvailabilityBadge } from './GymAvailabilityBadge';
import { SupersetModal } from './SupersetModal';
import { SupersetPosition } from './SupersetTag';
import './ProgramBuilder.css';
import './PrescriptionCardLayout.css';
import './ExercisePrescriptionCard.css';

/// No rest is planned, so the workout uses the account's own; the menu says so instead of a time.
const DEFAULT_REST = -1;

/// One planned exercise, the same in the workout editor and in a program day: a line saying what it
/// plans, which opens to its movement and rest, its sets, and its note. Whoever shows it holds the
/// edits and decides when they are saved.
export function ExercisePrescriptionCard({ exercise, onChange, edited = false, dimmed = false, open, onToggle, exercises, allExercises, rememberedRepWidths, onRemove, onMove, onPairExercises, onUnlinkExercise, onCustomExerciseCreated, onRestore }: {
  exercise: DraftExercise;
  onChange: (exercise: DraftExercise) => void;
  /** Marks an exercise holding edits its owner has not saved yet. */
  edited?: boolean;
  /** Steps back while a muscle it does not train is chosen. */
  dimmed?: boolean;
  /** Folded, the exercise is one line saying what it plans. */
  open: boolean;
  onToggle: (heading: HTMLElement) => void;
  exercises: Exercise[];
  /** Every exercise beside this one, itself included, for superset pairing. */
  allExercises: DraftExercise[];
  rememberedRepWidths: Map<number, number>;
  onRemove?: () => void;
  /** One place up (-1) or down (1) in the workout. */
  onMove: (by: -1 | 1) => void;
  onPairExercises: (targetLineId: string) => void;
  onUnlinkExercise: () => void;
  onCustomExerciseCreated?: () => Promise<void>;
  /** Offered only while there is a default to go back to. */
  onRestore?: () => Promise<void>;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [createdExercise, setCreatedExercise] = useState<Exercise | null>(null);
  const [supersetModalOpen, setSupersetModalOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  // What the set grid remembers (Range kept open, each set's span) belongs to the targets being
  // edited. Once others take their place it starts again.
  const [targetsRun, setTargetsRun] = useState(0);
  const forgetTargets = () => {
    rememberedRepWidths.clear();
    setTargetsRun(run => run + 1);
  };

  const selected = exercises.find(option => option.id === exercise.exerciseId)
    || (createdExercise?.id === exercise.exerciseId ? createdExercise : null)
    || (exercise.sourceName ? exercises.find(option => option.name.toLowerCase() === exercise.sourceName.toLowerCase() || option.aliases.some(a => a.toLowerCase() === exercise.sourceName.toLowerCase())) : undefined);
  const timed = selected?.trackingMode === 'duration';
  const selectExercise = (selectedExercise: Exercise | undefined) => {
    if (selectedExercise) {
      if ((selectedExercise.trackingMode === 'duration') !== timed) forgetTargets();
      onChange(selectDraftExercise(exercise, selectedExercise, exercises));
    }
    setPickerOpen(false);
  };

  const handleRestore = async () => {
    if (isRestoring || !onRestore) return;
    setIsRestoring(true);
    setRestoreError(null);
    try {
      await onRestore();
      forgetTargets();
    } catch (err) {
      setRestoreError(err instanceof Error ? err.message : 'Could not restore exercise.');
    } finally {
      setIsRestoring(false);
    }
  };

  const currentGroup = getSupersetGroup(exercise.sequenceGroup);
  const groupExercises = currentGroup ? allExercises.filter(e => getSupersetGroup(e.sequenceGroup) === currentGroup) : [];
  const partners = groupExercises.filter(e => e.lineId !== exercise.lineId);
  // A document can print a group letter on a single exercise; with no partner it is not paired.
  const isPaired = partners.length > 0;
  const partnerNames = partners.map(p => draftExerciseName(p, exercises)).join(', ');
  const exercisePos = groupExercises.findIndex(e => e.lineId === exercise.lineId) + 1;
  const title = draftExerciseName(exercise, exercises);
  const rest = plannedRestSeconds(exercise);
  // Sets written with a rest of their own answer for an exercise that has none, so there is no default to go back to.
  const canUseDefaultRest = plannedRestSeconds({ sets: exercise.sets }) === null;
  const place = allExercises.findIndex(e => e.lineId === exercise.lineId);

  return <div className={`import-exercise iex-card ${open ? 'iex-open' : ''} ${dimmed ? 'exercise-dimmed' : ''} ${isPaired ? 'exercise-card-superset-active' : ''}`}
    data-exercise-card data-import-exercise={exercise.lineId}>
    <ExerciseFold
      name={title}
      muscle={lineThumbMuscle(title, selected)}
      sets={exercise.sets}
      restSeconds={rest}
      timed={timed}
      badge={isPaired
        ? <SupersetPosition group={currentGroup} position={exercisePos || 1} partnerNames={partnerNames} />
        : undefined}
      status={exercise.exerciseId ? undefined : <span className="exercise-fold-status"><AlertTriangle size={13} aria-hidden="true" />Not linked</span>}
      edited={edited}
      open={open}
      onToggle={onToggle}
    />
    {open && <>
      {restoreError && (
        <CardFeedback className="restore-error" message={restoreError} action={{ label: 'Retry', onClick: () => void handleRestore() }} />
      )}
      <div className="iex-setup">
        <div className="iex-library-field">
          <Button variant="secondary" className="iex-library-trigger" aria-haspopup="dialog" data-import-field="library"
            disabled={isRestoring}
            aria-label={`Library exercise for ${title}`} onClick={() => setPickerOpen(true)}>
            <ArrowLeftRight size={15} aria-hidden="true" />
            <span className="import-library-name">
              {!exercise.exerciseId ? 'Link to library' : !selected || selected.name === title ? <>Swap<span className="iex-library-long"> exercise</span></> : selected.name}
            </span>
          </Button>
        </div>
        <div className="iex-rest-field" data-import-field="rest">
          <Select
            name={`exercise-rest-${exercise.lineId}`}
            ariaLabel={`Rest timer for ${title}`}
            title="Rest timer"
            icon={<Timer size={14} className="rest-timer-icon" />}
            value={rest ?? DEFAULT_REST}
            options={[...(canUseDefaultRest ? [{ value: DEFAULT_REST, label: 'Default' }] : []), ...restOptions(rest ?? undefined)]}
            onChange={val => onChange({ ...exercise, restSeconds: val === DEFAULT_REST ? null : Number(val) })}
          />
        </div>
        <DemoLink url={exercise.demoUrl} exerciseName={exercise.sourceName} />
        <MenuButton
          label={`Actions for ${title}`}
          triggerClassName="iex-menu-trigger"
          icon={isRestoring ? <LiftLoader size="sm" /> : undefined}
        >
          <MenuItem onClick={() => setSupersetModalOpen(true)}>
            <Link2 size={14} />
            <span>{isPaired ? `Superset options (Group ${currentGroup})` : 'Pair into superset'}</span>
          </MenuItem>
          {isPaired && (
            <MenuItem onClick={onUnlinkExercise}>
              <Unlink2 size={14} />
              <span>Unlink from superset</span>
            </MenuItem>
          )}
          {allExercises.length > 1 && <>
            <MenuItem disabled={place <= 0} onClick={() => onMove(-1)}><ArrowUp size={14} /><span>Move up</span></MenuItem>
            <MenuItem disabled={place === allExercises.length - 1} onClick={() => onMove(1)}><ArrowDown size={14} /><span>Move down</span></MenuItem>
          </>}
          {onRestore && (
            <MenuItem disabled={isRestoring} onClick={() => void handleRestore()}>
              <RotateCcw size={14} />
              <span>Restore default</span>
            </MenuItem>
          )}
          {onRemove && (
            <MenuItem destructive disabled={isRestoring}
              onClick={() => isExerciseEmpty(exercise) ? onRemove() : setRemoveOpen(true)}>
              <Trash2 size={14} />
              <span>Delete exercise</span>
            </MenuItem>
          )}
        </MenuButton>
      </div>
      <div className="iex-meta">
        <GymAvailabilityBadge exerciseId={exercise.exerciseId} />
        {selected && (
          <div className="import-exercise-muscles iex-muscle-badges" aria-label={`Target muscles: ${[selected.muscle, ...(selected.secondaryMuscles ?? [])].filter(Boolean).join(', ')}`}>
            <span className="pill pill-accent">{selected.muscle || 'Full body'}</span>
            {selected.secondaryMuscles && selected.secondaryMuscles.length > 0 && (
              <span className="pill pill-muted">{selected.secondaryMuscles[0]}</span>
            )}
            {selected.secondaryMuscles && selected.secondaryMuscles.length > 1 && (
              <span className="pill pill-muted pill-overflow" title={selected.secondaryMuscles.slice(1).join(', ')}>
                +{selected.secondaryMuscles.length - 1}
              </span>
            )}
          </div>
        )}
      </div>

      <ExerciseSetGrid key={targetsRun} exercise={exercise} title={title} timed={timed} rememberedRepWidths={rememberedRepWidths} onChange={onChange} />
      <TextAreaField variant="note" name={`exercise-notes-${exercise.lineId}`} className="iex-notes" label="Description"
        labelIcon={<NotebookPen size={14} />}
        value={exercise.notes ?? ''} placeholder="Cues, tempo or coaching notes"
        autoGrow maxLength={1000}
        onChange={event => onChange({ ...exercise, notes: event.target.value })} />
    </>}

    {pickerOpen && <Modal title={`Choose exercise for ${title.length > 32 ? `${title.slice(0, 30)}…` : title}`} wide onClose={() => setPickerOpen(false)}>
      <div className="modal-body import-library-picker">
        <p>Search the catalog by exercise, equipment, muscle, movement pattern, or alias.</p>
        <ExerciseLibrary
          exercises={exercises}
          action={exercise.exerciseId ? 'swap' : 'map'}
          currentExerciseId={exercise.exerciseId}
          preferredNames={exercise.substitutions ?? []}
          onSelect={id => selectExercise(id ? exercises.find(item => item.id === id) : undefined)}
        />
      </div>
      <div className="modal-actions">
        <Button variant="secondary" onClick={() => setCustomOpen(true)}>
          <Plus size={15} />Create custom exercise
        </Button>
        <Button variant="primary" onClick={() => setPickerOpen(false)}>Done</Button>
      </div>
    </Modal>}

    {customOpen && (
      <CustomExerciseModal
        initialName={/\b(?:weak\s+point|your\s+choice|pick\s+one|choose\s+one)\b|^N\/?A$/i.test(exercise.sourceName) || isPlaceholderName(exercise.sourceName) ? '' : exercise.sourceName}
        onClose={() => setCustomOpen(false)}
        onExerciseCreated={async (newExercise: CustomExerciseCreated) => {
          // Reload the account-owned library before mapping so the exercise picker and mapping
          // endpoint both observe the server-created row. A failed map is retried by the modal
          // with the same ID; it never submits a second create request. The row is linked from
          // the created exercise itself: this handler still holds the library as it was before
          // the reload, where the new exercise does not exist yet.
          await onCustomExerciseCreated?.();
          const created = customAsExercise(newExercise);
          setCreatedExercise(created);
          selectExercise(created);
          setCustomOpen(false);
          setPickerOpen(false);
        }}
      />
    )}

    {removeOpen && <Modal title="Delete this exercise?" onClose={() => setRemoveOpen(false)}>
      <div className="modal-body">
        <p>Delete <strong>{title}</strong> and its {exercise.sets.length} {exercise.sets.length === 1 ? 'set' : 'sets'} from this workout?</p>
      </div>
      <div className="modal-actions">
        <Button variant="tertiary" onClick={() => setRemoveOpen(false)}>Keep exercise</Button>
        <Button variant="destructive" onClick={() => { setRemoveOpen(false); onRemove?.(); }}><Trash2 size={15} />Delete exercise</Button>
      </div>
    </Modal>}

    {supersetModalOpen && (
      <SupersetModal
        open={supersetModalOpen}
        onClose={() => setSupersetModalOpen(false)}
        currentExerciseId={exercise.lineId}
        currentExerciseName={title}
        currentSequenceGroup={exercise.sequenceGroup}
        candidates={allExercises.map(e => {
          const name = draftExerciseName(e, exercises);
          return { id: e.lineId, name, sequenceGroup: e.sequenceGroup,
            muscle: lineThumbMuscle(name, exercises.find(item => item.id === e.exerciseId)) };
        })}
        onPair={targetId => onPairExercises(targetId)}
        onUnlink={onUnlinkExercise}
      />
    )}
  </div>;
}
