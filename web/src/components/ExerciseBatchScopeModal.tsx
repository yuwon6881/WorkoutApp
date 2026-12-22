import { useState } from 'react';
import { fieldLabel, type ChangeField, type EditScope, type ReachTarget } from '../lib/exerciseEditScope';
import { reviewDefaultScope, type ExerciseEdit, type PendingEdit } from '../lib/exerciseBatchEdit';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { Select, type SelectOption } from './ui/Select';
import './ExerciseScopeOptions.css';
import {InlineError} from './ui/InlineError';

type RowState = { scope: EditScope; carry: ChangeField[] };

/// A swap between reps and time brings its own targets, so its label says they go along.
const changeLabel = (item: PendingEdit, field: ChangeField) =>
  field === 'library' && item.reach.recounted ? `${fieldLabel(field)} with its new targets` : fieldLabel(field);

const workouts = (count: number) => `${count} other ${count === 1 ? 'workout' : 'workouts'}`;

function scopeOptions(item: PendingEdit): SelectOption<EditScope>[] {
  const linked = item.reach.program.some(target => target.repeat);
  const noun = linked ? 'Matching repeats' : 'Same exercise';
  return [
    { value: 'occurrence', label: 'This workout only' },
    ...(item.reach.block.length ? [{ value: 'block' as const, label: `${noun} in this block · ${item.reach.block.length}` }] : []),
    ...(item.reach.program.length > item.reach.block.length
      ? [{ value: 'program' as const, label: `${noun} in the program · ${item.reach.program.length}` }] : [])
  ];
}

function targetNote(target: ReachTarget, carry: readonly ChangeField[]): string {
  const notes = [
    !target.repeat && 'same name, not linked as a repeat',
    carry.includes('sets') && target.setsSkipped && 'sets stay as they are: its set plan differs',
    carry.includes('sets') && target.keptOwn > 0 && 'keeps its own planned reps, load and effort'
  ].filter(Boolean);
  return notes.length ? ` (${notes.join('; ')})` : '';
}

/// One review for everything edited on a day. Each exercise starts on this workout only; a wider
/// reach names every workout it would change and what it leaves alone, and each changed field can
/// travel or stay here on its own.
export function ExerciseBatchScopeModal({ pending, busy, error, onConfirm, onCancel }: {
  pending: PendingEdit[];
  busy: boolean;
  error: string | null;
  onConfirm: (edits: ExerciseEdit[]) => void;
  onCancel: () => void;
}) {
  const [rows, setRows] = useState<Record<string, RowState>>(() => Object.fromEntries(pending.map(item =>
    [item.base.lineId, { scope: reviewDefaultScope(), carry: item.fields }])));
  const update = (lineId: string, next: Partial<RowState>) => setRows(current => ({ ...current, [lineId]: { ...current[lineId], ...next } }));
  const reached = (item: PendingEdit) => {
    const row = rows[item.base.lineId];
    return row.scope === 'occurrence' || row.carry.length === 0 ? [] : item.reach[row.scope];
  };
  const changedWorkouts = new Set(pending.flatMap(item => reached(item).map(target => target.workoutLineId)));

  return <Modal title={`Save changes to ${pending.length} ${pending.length === 1 ? 'exercise' : 'exercises'}`} onClose={onCancel}>
    <div className="modal-body exercise-scope-body">
      <p>Only what you changed is carried over, and only to the workouts listed. Everything else keeps its own sets, rest and notes.</p>
      <ul className="exercise-batch-list" aria-label="Exercises being saved">
        {pending.map(item => {
          const row = rows[item.base.lineId];
          const targets = reached(item);
          const travels = item.fields.length > 0 && item.reach.program.length > 0;
          return <li className="exercise-batch-row exercise-batch-review" key={item.base.lineId}>
            <div className="exercise-batch-head">
              <span className="exercise-batch-name">
                <strong>{item.base.sourceName}</strong>
                <small>{item.fields.length ? item.fields.map(field => changeLabel(item, field)).join(', ') : 'library link'}{travels ? '' : ' · this workout only'}</small>
              </span>
              {travels && <Select<EditScope> ariaLabel={`Where to apply the changes to ${item.base.sourceName}`}
                value={row.scope} disabled={busy} options={scopeOptions(item)}
                onChange={scope => update(item.base.lineId, { scope })} />}
            </div>
            {travels && row.scope !== 'occurrence' && <>
              {item.fields.length > 1 && <fieldset className="exercise-batch-fields" disabled={busy}>
                <legend>Changes to carry over</legend>
                {item.fields.map(field => <label className="checkbox-row" key={field}>
                  <input type="checkbox" checked={row.carry.includes(field)}
                    onChange={event => update(item.base.lineId, {
                      carry: event.target.checked ? [...row.carry, field] : row.carry.filter(value => value !== field)
                    })} />
                  {changeLabel(item, field)}
                </label>)}
              </fieldset>}
              <ul className="exercise-batch-targets" aria-label={`Workouts ${item.base.sourceName} changes reach`}>
                {targets.map(target => <li key={target.lineId}>{target.label}{targetNote(target, row.carry)}</li>)}
                {targets.length === 0 && <li>No other workouts: choose a change to carry over.</li>}
              </ul>
            </>}
            {travels && item.reach.excluded.length > 0 && <details className="exercise-batch-excluded">
              <summary>Left unchanged · {item.reach.excluded.length}</summary>
              <ul>{item.reach.excluded.map(label => <li key={label}>{label}</li>)}</ul>
            </details>}
          </li>;
        })}
      </ul>
      <p role="status">{changedWorkouts.size ? `${workouts(changedWorkouts.size)} will also be updated.` : 'Only this workout will be updated.'}</p>
      {error && <InlineError>{error}</InlineError>}
    </div>
    <div className="modal-actions">
      <Button variant="tertiary" disabled={busy} onClick={onCancel}>Back</Button>
      <Button variant="primary" disabled={busy}
        onClick={() => onConfirm(pending.map(item => ({ base: item.base, edited: item.edited, ...rows[item.base.lineId] })))}>
        Save {pending.length} {pending.length === 1 ? 'exercise' : 'exercises'}
      </Button>
    </div>
  </Modal>;
}
