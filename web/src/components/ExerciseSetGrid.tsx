import { Plus, Trash2 } from 'lucide-react';
import type { DraftExercise, DraftSet } from '../types';
import { targetReserve } from '../lib/liveAdjustment';
import { targetRirLabel } from '../lib/training';
import { toggleRepMode, usesRepRange } from '../lib/repMode';
import { useTrackRir } from '../lib/trackRir';
import { applySetType, cleanTechniqueNotes, getSetType, hasOpenReps, type SetType } from '../lib/importSetTypes';
import { blankSet } from '../lib/importDraftWeeks';
import { Button } from './ui/Button';
import { Field } from './ui/Field';
import { RepModeToggle, RepPrescriptionControl } from './ui/RepPrescriptionControl';
import { RpeControl } from './ui/RpeControl';
import { SetTypeSelect } from './ui/SetTypeSelect';
import { SwipeableRow } from './ui/SwipeableRow';
import { WarmupRirNote } from './ui/WarmupRirNote';
import { ImportSetNotes } from './ImportSetNotes';
import './SetPrescriptionGrid.css';
import './ImportExerciseSets.css';

/// An exercise's planned sets: the column labels are printed once above rows of one height, so the
/// type, the reps, the effort and the remove button line up from set to set.
export function ExerciseSetGrid({ exercise, title, timed, rememberedRepWidths, onChange }: {
  exercise: DraftExercise;
  title: string;
  /** A hold or hang is prescribed in seconds, as it is in the workout. */
  timed: boolean;
  /** Each set's rep span, so turning Range off and on again brings it back. */
  rememberedRepWidths: Map<number, number>;
  onChange: (exercise: DraftExercise) => void;
}) {
  const trackRir = useTrackRir();
  const repRange = usesRepRange(exercise.sets.filter(set => !hasOpenReps(set)));

  const editSet = (index: number, patch: Partial<DraftSet>) =>
    onChange({ ...exercise, sets: exercise.sets.map((set, current) => current === index ? { ...set, ...patch } : set) });

  const removeSet = (index: number) => {
    const shiftedWidths = [...rememberedRepWidths.entries()]
      .filter(([setIndex]) => setIndex !== index)
      .map(([setIndex, width]) => [setIndex > index ? setIndex - 1 : setIndex, width] as const);
    rememberedRepWidths.clear();
    for (const [setIndex, width] of shiftedWidths) rememberedRepWidths.set(setIndex, width);
    onChange({ ...exercise, sets: exercise.sets.filter((_, current) => current !== index) });
  };

  const changeSetType = (index: number, newType: SetType) => {
    const patch = applySetType(exercise.sets[index], newType);
    let newSets = exercise.sets.map((s, i) => i === index ? { ...s, ...patch } : s);
    if (newType === 'warmup') {
      newSets = newSets.map((s, i) => i < index && !s.warmup ? { ...s, warmup: true, targetRpe: null, rir: null, rpeSource: 'userEdited', notes: cleanTechniqueNotes(s.notes) } : s);
    } else {
      newSets = newSets.map((s, i) => i > index && s.warmup ? { ...s, warmup: false, targetRpe: s.targetRpe ?? 8, notes: cleanTechniqueNotes(s.notes), rpeSource: 'userEdited' } : s);
    }
    onChange({ ...exercise, sets: newSets });
  };

  const addSet = () => {
    const previous = exercise.sets.at(-1) ?? blankSet();
    const previousWidth = rememberedRepWidths.get(exercise.sets.length - 1);
    if (previousWidth !== undefined && previousWidth > 0) rememberedRepWidths.set(exercise.sets.length, previousWidth);
    onChange({ ...exercise, sets: [...exercise.sets, { ...previous, warmup: false,
      targetRpe: timed || (!previous.warmup && previous.rir?.trim()) ? null : previous.targetRpe ?? 8,
      rir: timed || previous.warmup ? null : previous.rir,
      repsSource: 'userEdited', rpeSource: 'userEdited', restSource: 'userEdited' }] });
  };

  return <div className="iex-sets-col">
    <div className="iex-prescription-toolbar">
      <span>{timed ? 'Time targets' : 'Rep targets'}</span>
      <RepModeToggle
        range={repRange}
        label={`${timed ? 'Time' : 'Rep'} target for ${title}`}
        onChange={range => onChange({
          ...exercise,
          sets: toggleRepMode(exercise.sets, range, rememberedRepWidths)
            .map(set => hasOpenReps(set)
              ? set
              : { ...set, repsText: null, repsSource: 'userEdited' })
        })}
      />
    </div>
    <div className={`set-grid-wrap set-grid-typed iex-set-grid ${repRange ? 'set-grid-range' : 'set-grid-exact'} ${!trackRir ? 'iex-no-rir' : ''}`}>
      <div className="set-grid-head iex-set-head">
        <span className="set-grid-head-type" aria-hidden="true">Set type</span>
        <span className="set-grid-head-reps">
          <span aria-hidden="true">{timed ? 'Seconds' : 'Reps'}</span>
        </span>
        {trackRir && <span className="set-grid-head-rir" aria-hidden="true">RIR</span>}
      </div>
      <ol className="import-sets set-grid-list iex-set-list" aria-label={`Set prescriptions for ${title}`} data-import-field="sets">
        {exercise.sets.map((set, index) => {
          const effortLabel = targetRirLabel(set);
          const setDisplayNumber = exercise.sets
            .slice(0, index + 1)
            .filter(s => !!s.warmup === !!set.warmup).length;
          const kind = getSetType(set);
          const setName = `${set.warmup ? 'warm-up' : 'set'} ${setDisplayNumber}`;
          const remove = <Button variant="destructive" className="import-set-remove" aria-label={`Remove ${setName}`} onClick={() => removeSet(index)}>
            <Trash2 size={15} /><span className="sr-only">Delete</span>
          </Button>;
          return <li className={`import-set ${set.warmup ? 'warmup-row' : ''}`} key={index}>
            <SwipeableRow className="import-set-swipe-row" actions={remove} desktopActions={remove} actionsWidth={72} actionsLabel={`Actions for ${setName}`}>
              <div className="import-set-content set-grid-row iex-set-row" data-import-set-index={index}>
                <div className="import-set-heading">
                  <SetTypeSelect
                    name={`set-type-${exercise.lineId}-${index}`}
                    ariaLabel={`Set ${setDisplayNumber} type for ${title}`}
                    type={kind}
                    number={setDisplayNumber}
                    onChange={type => changeSetType(index, type)}
                  />
                </div>
                <div className="import-set-fields">
                  <RepPrescriptionControl
                    repMin={set.repMin}
                    repMax={set.repMax}
                    range={repRange}
                    nameMin={`rep-min-${exercise.lineId}-${index}`}
                    nameMax={`rep-max-${exercise.lineId}-${index}`}
                    nameSingle={`rep-${exercise.lineId}-${index}`}
                    dataImportIndex={index}
                    labelPrefix={`${title} ${setName}`}
                    openReps={!timed && hasOpenReps(set)}
                    seconds={timed}
                    onChange={({ repMin, repMax }) =>
                      editSet(index, { repMin, repMax, repsText: null, repsSource: 'userEdited' })
                    }
                  />
                  {!trackRir || timed ? null : set.warmup ? <WarmupRirNote dataImportIndex={index} /> : <div className="field rpe-field" data-import-field="targetRpe" data-import-set-index={index}>
                    <span>RIR</span>
                    <RpeControl
                      name={`target-rir-${exercise.lineId}-${index}`}
                      ariaLabel={`Target RIR for ${title} set ${setDisplayNumber}`}
                      value={effortLabel ? Math.round(targetReserve(set)) : null}
                      printedTarget={effortLabel?.replace(/ RIR$/, '')}
                      onChange={value => editSet(index, {
                        targetRpe: value !== null && value < 5 ? 10 - value : null,
                        rir: value !== null ? (value >= 5 ? '5+' : String(value)) : null,
                        rpeSource: 'userEdited'
                      })}
                    />
                  </div>}
                </div>
              </div>
            </SwipeableRow>
            {/* Only a set performed to a tempo has one to write down, so no other row carries the field. */}
            {(kind === 'tempo' || set.tempo !== null) && <Field className="iex-set-tempo" label="Tempo" maxLength={24}
              name={`set-tempo-${exercise.lineId}-${index}`} aria-label={`Tempo for ${title} ${setName}`}
              value={set.tempo ?? ''} placeholder="3-1-1-0"
              onChange={event => editSet(index, { tempo: event.target.value })}
              onBlur={event => editSet(index, { tempo: event.target.value.trim() || null })} />}
          </li>;
        })}
      </ol>
      <ImportSetNotes sets={exercise.sets} />
    </div>
    <div className="import-set-footer iex-set-footer">
      <Button variant="secondary" className="import-add-set iex-add-set" disabled={exercise.sets.length >= 24} onClick={addSet}>
        <Plus size={15} />Add another set
      </Button>
    </div>
  </div>;
}
