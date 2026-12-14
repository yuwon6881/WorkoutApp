import type {ReactNode} from 'react';
import {AlertCircle, Info} from 'lucide-react';
import './InlineError.css';

/**
 * A short message beside the control or action it concerns. Card- and page-level failures use
 * `CardFeedback`; this is for one line under a field, a dialog's actions, or a row.
 */
export function InlineError({
  children,
  tone = 'error',
  live,
  id,
  className,
}: {
  children: ReactNode;
  /** `hint` is a neutral nudge (such as a paste that needs another try), not a failure. */
  tone?: 'error' | 'hint';
  /** Announcement level; errors default to alert, hints to status. */
  live?: 'alert' | 'status' | 'off';
  id?: string;
  className?: string;
}) {
  const Icon = tone === 'hint' ? Info : AlertCircle;
  const level = live ?? (tone === 'hint' ? 'status' : 'alert');
  return (
    <p id={id} className={`inline-error ${tone} ${className ?? ''}`.trim()} role={level === 'off' ? undefined : level}>
      <Icon size={15} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
