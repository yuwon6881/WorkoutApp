import { ChevronDown, ChevronRight } from 'lucide-react';
import type { DraftWorkout, ImportDraft } from '../types';
import type { ImportIssueTarget } from '../lib/importAttentionRows';
import { formatWeeks } from '../lib/weekRanges';
import { Button } from './ui/Button';
import './ImportRepeatDays.css';

function dayNames(days: readonly DraftWorkout[]): string {
  const names = [...new Set(days.map(day => day.name.trim() || 'Untitled day'))];
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(' and ');
}

/// Which workouts the import treats as the same day coming round again. A change made when one is
/// finished can carry over to the rest, so the lifter can check the grouping before relying on it.
export function ImportRepeatDays({ draft, onFocusIssue }: { draft: ImportDraft; onFocusIssue: (target: ImportIssueTarget) => void }) {
  const groups = new Map<string, DraftWorkout[]>();
  const unsure: DraftWorkout[] = [];
  for (const day of draft.workouts) {
    if (day.isRestDay) continue;
    const group = day.repeatGroup?.trim();
    if (group) groups.set(group, [...groups.get(group) ?? [], day]);
    else if (day.repeatUncertain) unsure.push(day);
  }
  if (groups.size === 0 && unsure.length === 0) return null;

  const summary = [groups.size > 0 ? `${groups.size} ${groups.size === 1 ? 'day repeats' : 'days repeat'}` : null,
    unsure.length > 0 ? `${unsure.length} not matched` : null].filter(Boolean).join(' · ');

  return (
    <details className="ird">
      <summary>
        <span className="ird-title">Repeating days</span>
        <span className="muted ird-summary">{summary}<ChevronDown size={16} aria-hidden="true" /></span>
      </summary>
      <p className="muted ird-desc">
        These workouts are treated as the same day each time they come round. When you finish one, changes to its linked exercises can carry over to the others.
      </p>
      <ul className="ird-list">
        {[...groups.entries()].map(([group, days]) => {
          const exercises = days.flatMap(day => day.exercises);
          const linked = exercises.filter(exercise => exercise.repeatRole?.trim()).length;
          return <li key={group} className="ird-row">
            <span className="ird-copy">
              <strong>{dayNames(days)}</strong>
              <span className="muted">{formatWeeks(days.map(day => day.week))} · {linked === exercises.length ? 'every exercise linked' : `${linked} of ${exercises.length} exercises linked`}</span>
            </span>
            <Button variant="tertiary" className="ird-action" aria-label={`Check repeats of ${dayNames(days)}`}
              onClick={() => onFocusIssue({ workoutLineId: days[0].lineId, targetField: 'repeats' })}>
              Check<ChevronRight size={14} aria-hidden="true" />
            </Button>
          </li>;
        })}
        {unsure.map(day => <li key={day.lineId} className="ird-row">
          <span className="ird-copy">
            <strong>{day.name.trim() || 'Untitled day'}</strong>
            <span className="muted">Week {day.week} · may repeat an earlier day, but was not matched to one</span>
          </span>
          <Button variant="tertiary" className="ird-action" aria-label={`Check repeats of ${day.name.trim() || 'Untitled day'}, week ${day.week}`}
            onClick={() => onFocusIssue({ workoutLineId: day.lineId, targetField: 'repeats' })}>
            Check<ChevronRight size={14} aria-hidden="true" />
          </Button>
        </li>)}
      </ul>
    </details>
  );
}
