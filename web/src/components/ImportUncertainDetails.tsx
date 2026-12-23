import { useState } from 'react';
import { Check, ChevronRight, HelpCircle } from 'lucide-react';
import type { Exercise, ImportDraft, ImportView } from '../types';
import type { ImportIssueTarget } from '../lib/importAttentionRows';
import { applyImportOption, optionsAt } from '../lib/importOptions';
import { ImportUncertaintyOptions } from './ImportUncertaintyOptions';
import { Button } from './ui/Button';
import './ImportUncertainty.css';

/// Decides which field or surface within an exercise to highlight when inspecting an uncertainty issue.
export function resolveUncertaintyTargetField(issue: {
  message: string;
  setIndex?: number | null;
  targetField?: string | null;
}): string | undefined {
  if (issue.targetField) return issue.targetField;
  if (issue.setIndex != null) {
    if (/\b(rpe|rir)\b/i.test(issue.message)) return 'targetRpe';
    if (/\breps?\b/i.test(issue.message)) return 'repMin';
    if (/\brest\b/i.test(issue.message)) return 'rest';
    return undefined;
  }
  if (/\brest\b/i.test(issue.message)) return 'rest';
  if (/\b(set count|working sets?|sets? prescription|sets?)\b/i.test(issue.message)) {
    return 'sets';
  }
  return undefined;
}

const COLLAPSED_ROWS = 8;

/// Values the assistant was not sure of, each with a way to look at it, and one confirmation for all.
export function ImportUncertainDetails({ issues: uncertaintyIssues, draft, onFocusIssue, acknowledgedUncertainty, onAcknowledgeUncertainty, busy, exercises, onApplyOption }: {
  issues: NonNullable<ImportView['reviewIssues']>;
  draft: ImportDraft;
  onFocusIssue: (target: ImportIssueTarget) => void;
  acknowledgedUncertainty?: boolean;
  onAcknowledgeUncertainty?: (value: boolean) => void;
  busy?: boolean;
  exercises: Exercise[];
  onApplyOption?: (next: ImportDraft) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? uncertaintyIssues : uncertaintyIssues.slice(0, COLLAPSED_ROWS);
  return (
    <section className="irev-uncertainty" aria-label="Uncertain import details">
      <div className="irev-uncertainty-header">
        <div className="irev-uncertainty-title-group">
          <div className="irev-uncertainty-title-row">
            <span className="irev-uncertainty-icon-badge" aria-hidden="true">
              <HelpCircle size={16} />
            </span>
            <h3 className="irev-uncertainty-title">Uncertain details</h3>
            <span className="pill irev-count-pill">
              {uncertaintyIssues.length} {uncertaintyIssues.length === 1 ? 'item' : 'items'}
            </span>
          </div>
          <p className="muted irev-uncertainty-desc">
            Values flagged for your review. Confirm them below before creating the program.
          </p>
        </div>
      </div>
      <ul className="irev-uncertainty-list">
        {visible.map((issue, index) => {
          const colonIndex = issue.message.indexOf(': ');
          const hasColon = colonIndex > -1;
          const subject = hasColon ? issue.message.slice(0, colonIndex) : null;
          const reason = hasColon ? issue.message.slice(colonIndex + 2) : issue.message;
          const options = onApplyOption ? optionsAt(draft, issue) : [];
          return (
            <li key={`${issue.exerciseLineId}-${issue.setIndex}-${index}`} className="irev-uncertainty-row" role="listitem">
              <div className="irev-uncertainty-row-main">
                <span className="irev-uncertainty-row-icon" aria-hidden="true">
                  <HelpCircle size={15} />
                </span>
                <div className="irev-uncertainty-row-body">
                  {subject ? (
                    <>
                      <div className="irev-uncertainty-row-title-line">
                        <strong className="irev-uncertainty-row-title">{subject}</strong>
                        {issue.sourcePage && (
                          <span className="pill irev-source-pill" aria-label={`Source page ${issue.sourcePage}`}>p.{issue.sourcePage}</span>
                        )}
                      </div>
                      <span className="irev-uncertainty-row-reason">{reason}</span>
                    </>
                  ) : (
                    <div className="irev-uncertainty-row-title-line">
                      <span className="irev-uncertainty-row-message">{issue.message}</span>
                      {issue.sourcePage && (
                        <span className="pill irev-source-pill" aria-label={`Source page ${issue.sourcePage}`}>p.{issue.sourcePage}</span>
                      )}
                    </div>
                  )}
                  {options.length > 0 && (
                    <ImportUncertaintyOptions options={options} library={exercises} busy={busy}
                      onChoose={option => { const next = applyImportOption(draft, issue, option, exercises); if (next) onApplyOption?.(next); }} />
                  )}
                </div>
              </div>
              {issue.workoutLineId && issue.exerciseLineId && (
                <div className="irev-uncertainty-row-action">
                  <Button
                    variant="secondary"
                    className="irev-action-btn irev-uncertainty-inspect-btn"
                    aria-label={`Inspect ${issue.message}`}
                    onClick={() => onFocusIssue({
                      workoutLineId: issue.workoutLineId,
                      exerciseLineId: issue.exerciseLineId,
                      setIndex: issue.setIndex,
                      sourcePage: issue.sourcePage,
                      targetField: resolveUncertaintyTargetField(issue)
                    })}
                  >
                    Inspect <ChevronRight size={14} />
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {uncertaintyIssues.length > COLLAPSED_ROWS && (
        <Button variant="tertiary" className="irev-uncertainty-more" onClick={() => setShowAll(value => !value)}>
          {showAll ? 'Show fewer' : `Show all ${uncertaintyIssues.length}`}
        </Button>
      )}
      <div className={`irev-uncertainty-confirm-card ${acknowledgedUncertainty ? 'is-confirmed' : ''}`}>
        <label className="irev-uncertainty-confirm">
          <input
            type="checkbox"
            disabled={busy}
            checked={Boolean(acknowledgedUncertainty)}
            onChange={event => onAcknowledgeUncertainty?.(event.target.checked)}
            className="irev-uncertainty-checkbox"
          />
          <span className="irev-uncertainty-confirm-text">I reviewed these uncertain details.</span>
        </label>
        <div className="irev-uncertainty-confirm-status" aria-hidden="true">
          {acknowledgedUncertainty ? (
            <span className="irev-uncertainty-chip irev-uncertainty-chip--confirmed">
              <Check size={13} /> Reviewed
            </span>
          ) : (
            <span className="irev-uncertainty-chip irev-uncertainty-chip--pending">
              Confirmation required
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
