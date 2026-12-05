import { Loader2 } from 'lucide-react';
import type { FinishPlanUpdate } from './useFinishPlanUpdate';
import type { FinishPlanOption, FinishPlanTarget } from '../lib/finishPlanContract';
import { selectionPreview } from '../lib/finishPlanSelection';
import './ExerciseScopeOptions.css';
import { CardFeedback } from './ui/CardFeedback';

const describe = (target: FinishPlanTarget) => target.change ? `${target.label} · ${target.change}` : target.label;

function OptionReview({ option, ids, choose }: { option: FinishPlanOption; ids: string[]; choose: (ids: string[]) => void }) {
  const repeats = option.targets.filter(t => t.repeat && !t.skipped);
  const eligible = option.targets.filter(t => !t.skipped);
  const others = eligible.filter(t => !t.repeat);
  const exact = repeats.length > 0 && repeats.length === ids.length && repeats.every(t => ids.includes(t.id));
  const skipped = option.targets.filter(t => t.skipped);
  return <fieldset className="exercise-scope-options">
    <legend>{option.label}{option.source ? ` · from ${option.source}` : ''}</legend>
    <label className="checkbox-row exercise-scope-option"><input type="radio" name={option.key} checked={!ids.length} onChange={() => choose([])} />This workout only</label>
    <label className="checkbox-row exercise-scope-option"><input type="radio" name={option.key} disabled={!repeats.length} checked={exact}
      onChange={() => choose(repeats.map(t => t.id))} />Matching future workouts{repeats.length ? ` · ${repeats.length}` : ''}</label>
    {repeats.length
      ? repeats.map(t => <small key={t.id}>{describe(t)}</small>)
      : <small>No future workout is linked as a repeat of this one. You can still pick workouts below.</small>}
    {skipped.map(t => <small key={t.id}>Unchanged · {t.label}{t.reason ? `: ${t.reason}` : ''}</small>)}
    {!!option.excluded?.length && <details>
      <summary>Not offered · {option.excluded.length}</summary>
      {option.excluded.map(label => <small key={label}>{label}</small>)}
    </details>}
    {!!eligible.length && <details>
      <summary>Choose workouts ({ids.length} selected)</summary>
      {others.length > 0 && <small>Workouts not linked as repeats share only the exercise name. Check each one.</small>}
      {eligible.map(t => <label key={t.id} className="checkbox-row exercise-scope-option">
        <input type="checkbox" checked={ids.includes(t.id)} onChange={e => choose(e.target.checked ? [...ids, t.id] : ids.filter(id => id !== t.id))} />
        {describe(t)}{t.repeat ? '' : ' · not a linked repeat'}
      </label>)}
    </details>}
  </fieldset>;
}

/// The finish dialog's offer to carry this workout's plan changes into the program. Every change
/// starts on this workout only; each one can reach its linked future repeats or workouts picked one
/// by one, and the end of the review lists every workout that confirming will change.
export function FinishPlanChoice({ update, disabled }: { update: FinishPlanUpdate; disabled: boolean }) {
  if (update.status === 'loading') return <p className="muted finish-plan-checking" role="status">
    <Loader2 size={14} className="spin" aria-hidden="true" />Checking your program for the same exercises…
  </p>;
  const { summary } = update;
  if (!summary?.options) return update.error ? <div><CardFeedback message={update.error}
    action={{ label: 'Retry review', disabled, onClick: update.retry }} />
    <p className="muted">You can save just this workout, or retry reviewing program changes.</p>
    </div> : null;
  const affected = selectionPreview(summary.options, update.selected);

  return <fieldset className="exercise-scope-options finish-plan-choice" disabled={disabled}>
    <legend>Update future workouts?</legend>
    {summary.options.map(option => <OptionReview key={option.key} option={option} ids={update.selected[option.key] ?? []}
      choose={ids => update.select(option.key, ids)} />)}
    <div role="status">
      {affected.length === 0
        ? <p>Only this workout will be saved. The program stays as it is.</p>
        : <><p>{affected.length} {affected.length === 1 ? 'workout' : 'workouts'} will be updated:</p>
          {affected.map(item => <small key={item.label}>{item.label}: {item.changes.join('; ')}</small>)}</>}
    </div>
    {update.conflicts.length > 0 && <p className="error-text" role="alert">
      Two changed exercises would both update {update.conflicts.join(', ')}. Keep only one of them for that workout.
    </p>}
  </fieldset>;
}
