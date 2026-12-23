import { forwardRef } from 'react';
import { AlertTriangle, ChevronRight, Info } from 'lucide-react';
import type { Exercise, ImportDraft, ImportView } from '../types';
import type { AttentionFix } from '../lib/importAttentionFixes';
import type { AttentionRow, ImportIssueTarget } from '../lib/importAttentionRows';
import { Field } from './ui/Field';
import { Button } from './ui/Button';
import { ImportReviewIssues } from './ImportReviewIssues';
import { ImportRepeatDays } from './ImportRepeatDays';
import { ImportUncertainDetails } from './ImportUncertainDetails';
import { GymSwitcher } from './GymSwitcher';
import { useGymAvailabilityCheck } from '../lib/gymAvailability';
import { writtenMovementKey } from '../lib/draftExerciseSwap';
import './ImportReview.css';

/// The head of the review step: the program name and everything to settle or check before the
/// program can be created.
export const ImportReviewPanel = forwardRef<HTMLElement, {
  view: ImportView;
  draft: ImportDraft;
  attentionRows: AttentionRow[];
  onNameChange: (name: string) => void;
  onNameCommit: () => void;
  onFocusIssue: (target: ImportIssueTarget) => void;
  acknowledgedUncertainty?: boolean;
  onAcknowledgeUncertainty?: (value: boolean) => void;
  busy?: boolean;
  /// The library, to name the movements the assistant offered, and what to do with the draft once one is chosen.
  exercises?: Exercise[];
  onApplyOption?: (next: ImportDraft) => void;
  /// Settles a review item without opening the draft.
  onFix?: (fix: AttentionFix) => void;
}>(function ImportReviewPanel({ view, draft, attentionRows, onNameChange, onNameCommit, onFocusIssue, acknowledgedUncertainty, onAcknowledgeUncertainty, busy, exercises = [], onApplyOption, onFix }, ref) {
  const checkGym = useGymAvailabilityCheck();
  const uncertain = (view.reviewIssues ?? []).filter(issue => issue.code === 'external_uncertainty');
  const hasUncertainty = uncertain.length > 0;
  // Names linked from an earlier review's choice are announced, so a reused link is never silent.
  const rememberedLinks = (view.reviewIssues ?? []).filter(issue => issue.code === 'remembered_exercise_link');
  // Match the editor’s occurrence groups so each replacement can reach its repeats.
  const linked = new Map<string, { dayId: string; lineId: string; name: string; exerciseId: string }>();
  for (const day of draft.workouts) {
    for (const exercise of day.exercises) {
      const key = writtenMovementKey(exercise);
      if (exercise.exerciseId && !linked.has(key)) {
        linked.set(key, { dayId: day.lineId, lineId: exercise.lineId, name: exercise.sourceName, exerciseId: exercise.exerciseId });
      }
    }
  }
  const unavailable = [...linked.values()].flatMap(exercise => {
    const availability = checkGym(exercise.exerciseId);
    return availability.available ? [] : [{ ...exercise, availability }];
  });
  return (
    <section className="panel irev-panel" ref={ref}>
      <div className="irev-header">
        <div className="irev-header-title-row">
          <h2>Review</h2>
          {attentionRows.length === 0 && (!hasUncertainty || acknowledgedUncertainty) ? (
            <span className="irev-status-chip irev-status-chip--ready">
              <span>Ready to create</span>
            </span>
          ) : (
            <span className="irev-status-chip irev-status-chip--attention">
              <AlertTriangle size={14} />
              <span>{attentionRows.length > 0 ? `${attentionRows.length} to resolve` : 'Review needed'}</span>
            </span>
          )}
        </div>
      </div>

      <Field
        label="Program name"
        name="import-program-name"
        value={draft.programName}
        onChange={event => onNameChange(event.target.value)}
        onBlur={onNameCommit}
        className="irev-name-field"
      />

      {rememberedLinks.length > 0 && (
        <div className="irev-unresolved-banner" role="status">
          <Info size={16} className="irev-unresolved-icon" />
          {rememberedLinks.length === 1
            ? <span className="irev-unresolved-text">{rememberedLinks[0].message}</span>
            : <details className="irev-unresolved-text">
              <summary>{rememberedLinks.length} exercises are linked the way you linked them before</summary>
              <ul className="irev-remembered">{rememberedLinks.map(issue => <li key={issue.message}>{issue.message}</li>)}</ul>
            </details>}
        </div>
      )}

      <GymSwitcher />
      {unavailable[0] && (
        <section className="irev-gym-section" aria-label="Exercises unavailable at your gym">
          <div className="irev-unresolved-banner irev-gym-banner" role="status">
            <AlertTriangle size={16} className="irev-unresolved-icon irev-gym-icon" />
            <span className="irev-unresolved-text">
              {unavailable.length} {unavailable.length === 1 ? 'movement is' : 'movements are'} unavailable at your gym, <strong>{unavailable[0].availability.gymName}</strong>.
              Choose an exercise to replace it here, or swap it once a workout starts.
            </span>
          </div>
          <div className="irev-gym-list">
            {unavailable.map(item => (
              <div className="irev-gym-row" key={item.lineId}>
                <span><strong>{item.name}</strong><br /><span className="muted">{item.availability.marked ? 'Marked unavailable' : `Missing: ${item.availability.missing.join(', ')}`}</span></span>
                <Button variant="secondary" className="irev-action-btn" aria-label={`Replace ${item.name}`} onClick={() => onFocusIssue({ workoutLineId: item.dayId, exerciseLineId: item.lineId, targetField: 'library' })}>
                  Replace <ChevronRight size={14} />
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}

      <ImportReviewIssues rows={attentionRows} onFocusIssue={onFocusIssue} onFix={onFix} busy={busy} />
      {hasUncertainty && <ImportUncertainDetails issues={uncertain} draft={draft} onFocusIssue={onFocusIssue} busy={busy}
        acknowledgedUncertainty={acknowledgedUncertainty} onAcknowledgeUncertainty={onAcknowledgeUncertainty}
        exercises={exercises} onApplyOption={onApplyOption} />}
      <ImportRepeatDays draft={draft} onFocusIssue={onFocusIssue} />
    </section>
  );
});
