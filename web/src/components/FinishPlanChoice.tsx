import { Loader2 } from 'lucide-react';
import type { FinishPlanUpdate } from './useFinishPlanUpdate';
import type { FinishPlanOption, FinishPlanTarget } from '../lib/finishPlanContract';
import { applicableOptions, selectionPreview, targetWorkoutsSummary } from '../lib/finishPlanSelection';
import './ExerciseScopeOptions.css';
import { CardFeedback } from './ui/CardFeedback';
import {InlineError} from './ui/InlineError';

function OptionReview({ option, targets, ids, choose }: {
  option: FinishPlanOption;
  targets: FinishPlanTarget[];
  ids: string[];
  choose: (ids: string[]) => void;
}) {
  const updating = ids.length > 0;
  const { count, summary } = targetWorkoutsSummary(targets);
  return <fieldset className="exercise-scope-options finish-plan-option">
    <legend>{option.label}</legend>
    <label className="checkbox-row exercise-scope-option">
      <input type="radio" name={option.key} checked={!updating} onChange={() => choose([])} />
      <span>This workout only</span>
    </label>
    <label className="checkbox-row exercise-scope-option">
      <input type="radio" name={option.key} checked={updating} onChange={() => choose(targets.map(t => t.id))} />
      <span>
        Matching future workouts · {count}
        {summary && <small>{summary}</small>}
      </span>
    </label>
  </fieldset>;
}

/// The finish dialog's offer to carry this workout's plan changes into matching future workouts.
/// Shown only when at least one future workout can be updated; every change defaults to this workout only.
export function FinishPlanChoice({ update, disabled, titled = true }: {
  update: Pick<FinishPlanUpdate, 'status' | 'summary' | 'selected' | 'select' | 'conflicts' | 'error' | 'retry'>;
  disabled: boolean;
  /** False where the dialog's own title already asks the question. */
  titled?: boolean;
}) {
  if (update.status === 'loading') return <p className="muted finish-plan-checking" role="status">
    <Loader2 size={14} className="spin" aria-hidden="true" />Checking future workouts…
  </p>;
  const { summary } = update;
  if (!summary?.options) return update.error ? <div><CardFeedback message={update.error}
    action={{ label: 'Retry review', disabled, onClick: update.retry }} />
    <p className="muted">You can save just this workout, or retry checking future workouts.</p>
    </div> : null;

  const items = applicableOptions(summary.options);
  if (items.length === 0) return null;
  const affected = selectionPreview(summary.options, update.selected);

  return <fieldset className="exercise-scope-options finish-plan-choice" disabled={disabled} aria-label={titled ? undefined : 'Update future workouts?'}>
    {titled && <legend>Update future workouts?</legend>}
    {items.map(({ option, targets }) => (
      <OptionReview key={option.key} option={option} targets={targets}
        ids={update.selected[option.key] ?? []}
        choose={ids => update.select(option.key, ids)} />
    ))}
    {affected.length > 0 && (
      <p className="finish-plan-summary" role="status">
        {affected.length} future {affected.length === 1 ? 'workout' : 'workouts'} will be updated.
      </p>
    )}
    {update.conflicts.length > 0 && <InlineError>
      Two changed exercises would both update {update.conflicts.join(', ')}. Keep only one of them for that workout.
    </InlineError>}
  </fieldset>;
}
