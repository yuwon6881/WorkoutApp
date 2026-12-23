import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { AttentionRow, ImportIssueTarget } from '../lib/importAttentionRows';
import { fixLabel, type AttentionFix } from '../lib/importAttentionFixes';
import { Button } from './ui/Button';
import './ImportReviewIssues.css';

const COLLAPSED_ROWS = 5;

/// What must be settled before the program can be created. Each item opens the place it points at,
/// and one that needs no editing can be settled right here.
export function ImportReviewIssues({ rows, onFocusIssue, onFix, busy = false }: {
  rows: AttentionRow[];
  onFocusIssue: (target: ImportIssueTarget) => void;
  onFix?: (fix: AttentionFix) => void;
  busy?: boolean;
}) {
  const [showAll, setShowAll] = useState(false);
  if (rows.length === 0) return null;

  const visible = showAll ? rows : rows.slice(0, COLLAPSED_ROWS);
  const keepable = rows.flatMap(row => row.fix?.kind === 'keep-written' ? [row.fix] : []);

  return (
    <section className="iri" aria-labelledby="import-review-issues-title">
      <div className="iri-heading">
        <div>
          <h3 id="import-review-issues-title" className="iri-title">Needs attention</h3>
          <p className="muted iri-desc">Settle these to create the program. Undoing an edit brings its item back.</p>
        </div>
        {onFix && keepable.length > 1 && (
          <Button variant="tertiary" className="iri-keep-all" disabled={busy}
            onClick={() => onFix({ kind: 'keep-written', keys: keepable.flatMap(fix => fix.keys) })}>
            Keep all {keepable.length} as written
          </Button>
        )}
      </div>

      <ul className="iri-list" aria-label="Import issues">
        {visible.map(row => {
          const fix = row.fix;
          return (
            <li className="iri-row" key={row.key}>
              <div className="iri-copy">
                <strong className="iri-row-title">{row.title}</strong>
                {row.place && <span className="iri-place">{row.place}</span>}
                {row.message && <span className="iri-message">{row.message}</span>}
              </div>
              <div className="iri-actions">
                {fix && onFix && (
                  <Button variant="tertiary" className="iri-action" disabled={busy}
                    aria-label={`${fixLabel(fix)}: ${row.title}${row.place ? `, ${row.place}` : ''}`} onClick={() => onFix(fix)}>
                    {fixLabel(fix)}
                  </Button>
                )}
                <Button variant="secondary" className="iri-action" aria-label={row.ariaLabel} onClick={() => onFocusIssue(row.target)}>
                  {row.action}<ChevronRight size={14} aria-hidden="true" />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      {rows.length > COLLAPSED_ROWS && (
        <div className="iri-footer">
          <span className="muted">Showing {visible.length} of {rows.length}</span>
          <Button variant="tertiary" className="iri-action" onClick={() => setShowAll(value => !value)}>
            {showAll ? 'Show fewer' : `Show all ${rows.length}`}
          </Button>
        </div>
      )}
    </section>
  );
}
