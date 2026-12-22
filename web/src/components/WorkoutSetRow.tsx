import { memo, useEffect, useState } from 'react';
import { Check, Pause, Trash2 } from 'lucide-react';
import type { LoggedSet, Preferences, SessionExercise, SetPrescription } from '../types';
import { defaultLoadStepKg, toDisplay, toKg } from '../lib/training';
import { formatTypedNumber } from '../lib/numberInput';
import { plannedRirChoices } from '../lib/rirTarget';
import { setTarget } from '../lib/setTarget';
import { percentagePrescription } from '../lib/oneRepMax';
import { effortPatch, effortValue, loadIsEditable } from '../lib/workoutDraft';
import { Button } from './ui/Button';
import { RepsRirControl } from './ui/RepsRirControl';
import { SetTypeSelect } from './ui/SetTypeSelect';
import { SwipeableRow } from './ui/SwipeableRow';
import { useWindowTier } from '../lib/breakpoints';
import type { SetType } from '../lib/importSetTypes';
import { sessionSetType } from '../lib/workoutSetTypes';
import { availableLoadAtDisplay, nextAvailableDisplayLoad, nextAvailableLoad } from '../lib/exerciseLoads';
import { partialTechniqueLabel } from '../lib/importSetTypes';
import { isTimedExercise, timedTargetSeconds } from '../lib/setDuration';
import { discardStopwatch } from '../lib/setStopwatch';
import { WorkoutSetTimeCell } from './WorkoutSetTimeCell';
import { WorkoutLoadInput } from './WorkoutLoadInput';
import { validateLoggedWeight } from '../lib/validation';
import { useTrackRir } from '../lib/trackRir';
import { loadEntryFor, loadFieldName, loadSign } from '../lib/resistanceVariant';

export const WorkoutSetRow = memo(function WorkoutSetRow({
  set,
  si,
  ei,
  exercise,
  label,
  warmup,
  waiting,
  removable,
  plan,
  unplanned = false,
  current = false,
  unit,
  loadStepKg: resolvedStepKg,
  availableLoadsKg,
  editSet,
  toggle,
  paused,
  setTypes,
  onSetType,
  onRemoveSet
}: {
  set: LoggedSet;
  si: number;
  ei: number;
  exercise: Pick<SessionExercise, 'id' | 'name' | 'loadModel' | 'trackingMode' | 'weightBasis'>;
  label: string;
  warmup: boolean;
  waiting: boolean;
  removable: boolean;
  plan: SetPrescription | undefined;
  unplanned?: boolean;
  /** The first set still to log in this exercise, marked as the one the lifter is on. */
  current?: boolean;
  unit: Preferences['unit'];
  loadStepKg?: number;
  availableLoadsKg?: number[] | null;
  editSet: (ei: number, si: number, patch: Partial<LoggedSet>) => void;
  toggle: (ei: number, si: number) => void | boolean | Promise<void | boolean>;
  /** While the workout clock is stopped a set can be edited but not newly logged. */
  paused: boolean;
  /** The types this set may take here (warm-ups stay a leading block). */
  setTypes: SetType[];
  onSetType: (si: number, type: SetType) => void;
  onRemoveSet: (si: number) => void;
}) {
  // Set only by the tap that logs a set, so rows already done do not replay it when shown again.
  const trackRir = useTrackRir();
  const [justLogged, setJustLogged] = useState(false);
  const [nudging, setNudging] = useState(false);
  // The marks normally clear when their animation ends; a backgrounded tab sends no animation
  // events, so they also expire, and the next log or nudge can play again.
  useEffect(() => {
    if (!justLogged && !nudging) return;
    const timer = window.setTimeout(() => { setJustLogged(false); setNudging(false); }, 800);
    return () => window.clearTimeout(timer);
  }, [justLogged, nudging]);
  const shown = toDisplay(set.weightKg, unit);
  const stepKg = resolvedStepKg ?? defaultLoadStepKg(unit);
  const loadEntry = loadEntryFor(exercise);
  const sign = loadSign(loadEntry);
  const loadEditable = loadIsEditable(exercise);
  const partialTechnique = plan ? partialTechniqueLabel(plan) : null;
  const timed = isTimedExercise(exercise);
  const type = sessionSetType(set, plan);
  // Phones hide delete behind a sideways swipe on the row; wider layouts keep it at the row's end.
  const compact = useWindowTier() === 'compact';
  const setName = `${exercise.name} set ${si + 1}`;
  const locked = paused && !set.done;
  // Sets are logged in order; the tick still answers a tap, with a nudge and a note naming the set to log first.
  const targetPlan = unplanned ? undefined : plan;
  const target = setTarget(set, targetPlan, exercise, unit, trackRir);
  const prescribedPercentage = percentagePrescription(targetPlan?.loadText, targetPlan?.notes);
  const targetDescription = `set-target-reason-${set.id}`;
  // The target load only speaks up while the entered one differs from it.
  const offTarget = target.load !== null && set.weightKg !== set.suggestion?.suggestedLoadKg;
  // The next load the exercise allows: its own weight list when it has one, else its increment.
  const hasList = Boolean(availableLoadsKg?.length);
  const fixedLoad = !hasList && stepKg <= 0;
  const roundLoad = (value: number) => Number(value.toFixed(6));
  const steppedLoadKg = (fromKg: number | null, direction: 1 | -1): number | null => {
    if (hasList) return nextAvailableLoad(fromKg, availableLoadsKg!, direction);
    if (stepKg <= 0) return fromKg;
    if (fromKg === null) return direction === 1 ? 0 : null;
    if (direction === 1) return fromKg >= 1000 ? fromKg : Math.min(1000, roundLoad(fromKg + stepKg));
    return fromKg <= 0 ? null : Math.max(0, roundLoad(fromKg - stepKg));
  };
  const canonicalLoad = (value: number | null) => availableLoadAtDisplay(value, availableLoadsKg ?? [], unit) ?? toKg(value, unit);
  const remove = () => {
    discardStopwatch(set.id);
    onRemoveSet(si);
  };

  const triggerNudge = () => {
    setNudging(false);
    window.requestAnimationFrame(() => {
      setNudging(true);
    });
  };

  const row = (
    <div
      data-set-id={set.id}
      className={`workout-set-row ${set.done ? 'done' : ''} ${warmup ? 'warmup-row' : ''} ${
        target.load ? 'has-suggestion' : ''
      } ${current && !set.done ? 'current' : ''} ${justLogged ? 'just-logged' : ''} ${nudging ? 'nudge' : ''} ${timed ? 'timed-row' : ''}`.replace(/\s+/g, ' ').trim()}
      onAnimationEnd={event => { if (event.target === event.currentTarget) { setJustLogged(false); setNudging(false); } }}
    >
      <SetTypeSelect
        compact
        name={`set-type-${exercise.id}-${si}`}
        ariaLabel={`Set type for ${setName}`}
        type={type}
        number={Number(label.replace(/\D/g, '')) || si + 1}
        types={setTypes}
        onChange={next => onSetType(si, next)}
      />

      {/* The target the progression set at the start: fixed for the session, with its reason. */}
      <div className="set-target-cell" title={target.reason ?? undefined}
        aria-describedby={target.reason ? targetDescription : undefined}>
        <span className="target-text">{target.reps}</span>
        {prescribedPercentage && <small className="set-percentage-target">{prescribedPercentage}</small>}
        {partialTechnique && <small className="set-technique-note">{partialTechnique}</small>}
        {target.load && <small className={`suggestion-text ${offTarget ? 'differs' : ''}`.trim()}>{target.load}</small>}
        {target.reason && <span id={targetDescription} className="sr-only">{target.reason}</span>}
      </div>

      <div className={`set-input-cell load-cell load-${loadEntry}`}>
        {sign && <span className="load-sign" aria-hidden="true">{sign}</span>}
        {loadEditable ? <WorkoutLoadInput
          name={`weight-${exercise.id}-${si}`}
          ariaLabel={`${exercise.name} set ${si + 1} ${loadFieldName(loadEntry, exercise)}`}
          value={shown}
          validate={value => validateLoggedWeight(canonicalLoad(value))}
          onStep={(direction, typed) => {
            if (fixedLoad) return;
            const next = steppedLoadKg(typed === undefined ? set.weightKg : canonicalLoad(typed), direction);
            if (!validateLoggedWeight(next)) editSet(ei, si, { weightKg: next });
          }}
          keypad={{
            label: `${exercise.name} set ${si + 1}${exercise.weightBasis === 'per_side' ? ' (per side)' : ''}`,
            unit,
            stepLabel: hasList || fixedLoad ? null : formatTypedNumber(toDisplay(stepKg, unit), 3),
            stepDisabled: fixedLoad,
            stepFrom: (from, direction) => hasList
              ? nextAvailableDisplayLoad(from, availableLoadsKg!, direction, unit)
              : toDisplay(steppedLoadKg(toKg(from, unit), direction), unit)
          }}
          // Correcting a logged set keeps it logged; only the log button unlogs a set.
          onChange={value => editSet(ei, si, { weightKg: canonicalLoad(value) })}
        /> : <span className="set-fixed-load">
          {loadEntry === 'bodyweight' ? <><span aria-hidden="true">BW</span><span className="sr-only">Bodyweight</span></> : 'No load'}
        </span>}
      </div>

      {timed ? (
        // Reps in reserve has no meaning for a hold, so the time spans the reps and RIR columns.
        <WorkoutSetTimeCell
          set={set}
          label={`${exercise.name} set ${si + 1}`}
          targetSeconds={timedTargetSeconds(targetPlan)}
          onChange={durationSeconds => editSet(ei, si, { durationSeconds })}
        />
      ) : (
        <RepsRirControl name={`reps-${exercise.id}-${si}`} label={`${exercise.name} set ${si + 1}`}
          hint={target.reps && target.reps !== '—' ? target.reps : null} targetRir={trackRir && !warmup && !unplanned ? plannedRirChoices(plan) : []}
          reps={set.reps} rir={effortValue(set)} trackRir={trackRir}
          onChange={(reps, rir) => editSet(ei, si, { reps, ...(trackRir ? effortPatch(rir) : {}) })} />
      )}

      <div className="set-action-cell log-cell">
        <Button
          presentation="plain"
          className={`set-log-checkbox ${set.done ? 'checked' : ''} ${locked ? 'paused-lock' : ''}`}
          aria-label={`${set.done ? 'Unlog' : 'Log'} ${exercise.name} set ${si + 1}${locked ? ' (workout paused)' : waiting ? ' (log earlier sets first)' : ''}`}
          aria-pressed={set.done}
          onClick={async () => {
            // toggle captures any running stopwatch before validating the completed set.
            const res = await toggle(ei, si);
            if (res === false && !set.done) {
              triggerNudge();
            } else if (res !== false && !set.done) {
              setJustLogged(true);
            }
          }}
        >
          {locked ? <Pause size={16} /> : <Check size={18} strokeWidth={set.done ? 3 : 2} />}
        </Button>
      </div>

      {!compact && <div className="set-action-cell del-cell">
        <Button
          variant="tertiary"
          className="set-del-btn"
          aria-label={`Remove ${setName}`}
          title="Delete set"
          disabled={!removable}
          onClick={remove}
        >
          <Trash2 size={16} />
        </Button>
      </div>}
    </div>
  );

  if (!compact || !removable) return row;
  return (
    <SwipeableRow
      adaptive
      className="workout-set-swipe"
      actionsWidth={96}
      actionsLabel={`Actions for ${setName}`}
      actions={(
        <Button variant="destructive" aria-label={`Remove ${setName}`} onClick={remove}>
          <Trash2 size={16} />
          <span>Delete</span>
        </Button>
      )}
    >
      {row}
    </SwipeableRow>
  );
});
