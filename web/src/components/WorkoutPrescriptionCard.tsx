import { useState } from 'react';
import { AlertTriangle, ArrowLeftRight, FileText, Link2, Plus, RefreshCw, RotateCcw, Timer, Trash2, Unlink2, X } from 'lucide-react';
import type { Exercise, SetPrescription, TemplateExercise } from '../types';
import { restOptions } from '../lib/training';
import { withExerciseResistance } from '../lib/draftExerciseSwap';
import { demoUrlForName } from '../lib/demoLinks';
import { lineThumbMuscle } from '../lib/muscleThumbTarget';
import { plannedRestSeconds } from '../lib/setSummary';
import { MAX_SUBSTITUTIONS } from '../lib/validation';
import { Button } from './ui/Button';
import { DemoLink } from './ui/DemoLink';
import { Field, TextAreaField } from './ui/Field';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { Select } from './ui/Select';
import { getSupersetGroup, isSuperset } from '../lib/supersets';
import { ExerciseFold } from './ExerciseFold';
import { SupersetModal } from './SupersetModal';
import { SupersetPosition } from './SupersetTag';
import { WorkoutPrescriptionSets } from './WorkoutPrescriptionSets';
import './Superset.css';
import './WorkoutBuilder.css';
import './PrescriptionCardLayout.css';

export function WorkoutPrescriptionCard({
  exercise,
  open,
  onToggle,
  index,
  exercises,
  allExercises,
  onUpdateExercise,
  onRemoveExercise,
  onOpenSwap,
  onPairExercises,
  onUnlinkExercise,
  onAddSet,
  onUpdateSet,
  onRemoveSet,
  onRestoreExercise
}: {
  exercise: TemplateExercise;
  /** Folded, the exercise is one line saying what it plans. */
  open: boolean;
  onToggle: (heading: HTMLElement) => void;
  index: number;
  exercises: Exercise[];
  allExercises?: TemplateExercise[];
  onUpdateExercise: (patch: Partial<TemplateExercise>) => void;
  onRemoveExercise: () => void;
  onOpenSwap: () => void;
  onPairExercises?: (targetExerciseId: string) => void;
  onUnlinkExercise?: () => void;
  onAddSet: () => void;
  onUpdateSet: (setIndex: number, patch: Partial<SetPrescription>) => void;
  onRemoveSet: (setIndex: number) => void;
  onRestoreExercise?: () => void;
}) {
  const [supersetModalOpen, setSupersetModalOpen] = useState(false);
  const linked = exercises.find(item => item.id === exercise.exerciseId)
    || (exercise.name ? exercises.find(option => option.name.toLowerCase() === exercise.name.toLowerCase() || option.aliases.some(a => a.toLowerCase() === exercise.name.toLowerCase())) : undefined);

  const applySubstitution = (subName: string) => {
    const matched = exercises.find(
      e => e.name.toLowerCase() === subName.toLowerCase() || e.aliases.some(a => a.toLowerCase() === subName.toLowerCase())
    );
    if (!matched) return;
    const oldLibrary = exercises.find(e => e.id === exercise.exerciseId);
    const oldName = oldLibrary?.name || exercise.name;
    const remainingSubs = [oldName, ...exercise.substitutions.filter(s => s.toLowerCase() !== subName.toLowerCase())].slice(0, MAX_SUBSTITUTIONS);
    onUpdateExercise({
      name: matched.name,
      sourceName: matched.name,
      exerciseId: matched.id,
      loadModel: matched.loadModel ?? 'external',
      sets: withExerciseResistance(exercise.sets, matched),
      substitutions: remainingSubs,
      demoUrl: demoUrlForName(exercise.demoLinks, matched.name)
    });
  };

  const validSubstitutions = exercise.substitutions.filter(sub =>
    exercises.some(e => e.name.toLowerCase() === sub.toLowerCase() || e.aliases.some(a => a.toLowerCase() === sub.toLowerCase()))
  );

  const currentGroup = getSupersetGroup(exercise.sequenceGroup);
  const isPaired = isSuperset(exercise.sequenceGroup);
  const partners = isPaired
    ? (allExercises ?? []).filter(e => e.id !== exercise.id && getSupersetGroup(e.sequenceGroup) === currentGroup)
    : [];
  const partnerNames = partners.map(p => p.name).join(', ');
  const groupExercises = (allExercises ?? []).filter(
    e => getSupersetGroup(e.sequenceGroup) === currentGroup
  );
  const exercisePos = groupExercises.findIndex(e => e.id === exercise.id) + 1;
  const rest = plannedRestSeconds(exercise);
  // The title already names a linked exercise, so the mapping only earns space once the two
  // disagree: a renamed slot, or one that is not in the library at all.
  const showMapping = !linked || linked.name.trim().toLowerCase() !== exercise.name.trim().toLowerCase();

  return (
    <div className={`import-exercise workout-builder-exercise-card ${isPaired ? 'exercise-card-superset-active' : ''}`} data-exercise-card>
      <ExerciseFold
        name={exercise.name}
        muscle={lineThumbMuscle(exercise.name, linked)}
        sets={exercise.sets}
        restSeconds={rest}
        timed={linked?.trackingMode === 'duration'}
        badge={partners.length > 0
          ? <SupersetPosition group={currentGroup} position={exercisePos || 1} partnerNames={partnerNames} />
          : undefined}
        status={exercise.exerciseId ? undefined : <span className="exercise-fold-status"><AlertTriangle size={13} aria-hidden="true" />Not in library</span>}
        open={open}
        onToggle={onToggle}
      />
      {open && <>
        <div className="builder-exercise-heading">
          <Field
            name={`workout-exercise-name-${exercise.id}`}
            className="builder-exercise-name"
            label="Name"
            aria-label={`Name for exercise ${index + 1}`}
            autoCorrect="off"
            spellCheck={false}
            value={exercise.name}
            onChange={e => onUpdateExercise({ name: e.target.value, sourceName: e.target.value })}
          />
          <div className="topbar-actions">
            <DemoLink url={exercise.demoUrl} exerciseName={exercise.name} />
            <MenuButton label={`Actions for ${exercise.name}`} variant="tertiary" portal>
              <MenuItem onClick={onOpenSwap}>
                <RefreshCw size={15} />
                Swap exercise
              </MenuItem>
              {exercise.canRestore && onRestoreExercise && (
                <MenuItem onClick={onRestoreExercise}>
                  <RotateCcw size={15} />
                  Restore default
                </MenuItem>
              )}
              {isPaired && onUnlinkExercise && (
                <MenuItem onClick={onUnlinkExercise}>
                  <Unlink2 size={15} />
                  Unlink from superset
                </MenuItem>
              )}
              <MenuItem destructive onClick={onRemoveExercise}>
                <Trash2 size={15} />
                Remove exercise
              </MenuItem>
            </MenuButton>
          </div>
        </div>

        <div className="import-fields builder-exercise-fields">
          {showMapping && (
            <div className="field import-library-field">
              <span>Library exercise</span>
              <Button
                variant="secondary"
                className="import-library-trigger"
                aria-label={`Library exercise for ${exercise.name}`}
                onClick={onOpenSwap}
              >
                {linked?.name ?? 'Map to library'}
              </Button>
            </div>
          )}
          {linked && (
            <div className="import-exercise-muscles" aria-label={`Target muscles: ${[linked.muscle, ...(linked.secondaryMuscles ?? [])].filter(Boolean).join(', ')}`}>
              <span className="pill pill-accent">{linked.muscle || 'Full body'}</span>
              {linked.secondaryMuscles && linked.secondaryMuscles.length > 0 && (
                <span className="pill pill-muted">{linked.secondaryMuscles[0]}</span>
              )}
              {linked.secondaryMuscles && linked.secondaryMuscles.length > 1 && (
                <span className="pill pill-muted pill-overflow" title={linked.secondaryMuscles.slice(1).join(', ')}>
                  +{linked.secondaryMuscles.length - 1}
                </span>
              )}
            </div>
          )}
          <div className="field import-superset-field">
            <span>Superset</span>
            <Button
              variant="secondary"
              className={`superset-trigger ${isPaired ? 'paired' : ''}`}
              aria-label={`Superset options for ${exercise.name}`}
              onClick={() => setSupersetModalOpen(true)}
            >
              <Link2 size={14} />
              <span>
                {isPaired
                  ? `${currentGroup}${exercisePos || 1} · ${partners.length} paired`
                  : 'Link superset'}
              </span>
            </Button>
          </div>
          <div className="field import-rest-field">
            <span>Rest</span>
            <Select
              name={`workout-exercise-rest-${exercise.id}`}
              ariaLabel={`Rest timer for ${exercise.name}`}
              title="Rest timer"
              icon={<Timer size={14} className="rest-timer-icon" />}
              value={rest ?? 90}
              options={restOptions(rest)}
              onChange={val => onUpdateExercise({ restSeconds: Number(val) })}
            />
          </div>
          {validSubstitutions.length > 0 && (
            <div className="field import-substitutions-field">
              <span>Substitutions</span>
              <div className="substitution-chips-row" role="group" aria-label={`Substitutions for ${exercise.name}`}>
                {validSubstitutions.map(sub => (
                  <span key={sub} className="substitution-chip">
                    <Button presentation="plain" className="substitution-swap-btn"
                      aria-label={`Swap ${exercise.name} for ${sub}`}
                      onClick={() => applySubstitution(sub)}>
                      <ArrowLeftRight size={13} className="swap-icon" />
                      <span>{sub}</span>
                    </Button>
                    <Button
                      presentation="plain"
                      className="chip-remove-btn"
                      aria-label={`Remove substitution ${sub}`}
                      onClick={() => onUpdateExercise({
                        substitutions: exercise.substitutions.filter(s => s.toLowerCase() !== sub.toLowerCase())
                      })}
                    >
                      <X size={12} />
                    </Button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>

        <WorkoutPrescriptionSets exercise={exercise} timed={linked?.trackingMode === 'duration'} onUpdateSet={onUpdateSet} onRemoveSet={onRemoveSet} />

        <div className="import-set-footer">
          <Button
            variant="secondary"
            className="import-add-set"
            disabled={exercise.sets.length >= 24}
            onClick={onAddSet}
          >
            <Plus size={15} />
            Add set
          </Button>
        </div>

        <TextAreaField
          name={`workout-exercise-notes-${exercise.id}`}
          className="import-exercise-notes"
          label={
            <span className="import-note-label">
              <FileText size={15} />
              Coaching notes
            </span>
          }
          value={exercise.note}
          placeholder="Cues, setup or coaching notes for this exercise"
          onChange={e => onUpdateExercise({ note: e.target.value })}
        />
      </>}

      <SupersetModal
        open={supersetModalOpen}
        onClose={() => setSupersetModalOpen(false)}
        currentExerciseId={exercise.id}
        currentExerciseName={exercise.name}
        currentSequenceGroup={exercise.sequenceGroup}
        candidates={(allExercises ?? []).map(e => ({
          id: e.id,
          name: e.name,
          sequenceGroup: e.sequenceGroup
        }))}
        onPair={targetId => onPairExercises?.(targetId)}
        onUnlink={() => onUnlinkExercise?.()}
      />
    </div>
  );
}
