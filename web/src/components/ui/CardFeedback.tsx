import type {ReactNode} from 'react';
import {AlertTriangle, CheckCircle2, Info, type LucideIcon} from 'lucide-react';
import {Button} from './Button';
import './CardFeedback.css';

export type CardFeedbackTone = 'error' | 'warning' | 'success' | 'info';

const TONE_ICONS: Record<CardFeedbackTone, LucideIcon> = {
  error: AlertTriangle,
  warning: AlertTriangle,
  success: CheckCircle2,
  info: Info,
};

/** The one surface for a card- or page-level message: a tone icon tile, readable copy, and trailing actions. */
export function CardFeedback({
  tone = 'error',
  title,
  message,
  detail,
  action,
  actions,
  icon,
  className,
  live,
  children,
}: {
  tone?: CardFeedbackTone;
  title?: string;
  message: ReactNode;
  /** Supporting diagnostics, shown only when the person opens the disclosure. */
  detail?: string;
  action?: {label: string; onClick: () => void; disabled?: boolean};
  /** Custom trailing actions, for buttons that need icons or more than one choice. */
  actions?: ReactNode;
  /** Replaces the tone icon when a more specific one says more, such as offline. */
  icon?: LucideIcon;
  className?: string;
  /** Overrides the announcement level; errors and warnings default to alert, the rest to status. */
  live?: 'alert' | 'status';
  /** Extra structured content under the message, such as a list of problems. */
  children?: ReactNode;
}) {
  const Icon = icon ?? TONE_ICONS[tone];
  const role = live ?? (tone === 'success' || tone === 'info' ? 'status' : 'alert');
  const hasActions = Boolean(action || actions);
  return (
    <div className={`card-feedback ${tone} ${className ?? ''}`.trim()} role={role}>
      <span className="card-feedback-icon" aria-hidden="true"><Icon size={18} /></span>
      <div className={`card-feedback-content${hasActions ? '' : ' no-actions'}`}>
        <div className="card-feedback-copy">
          {title && <strong>{title}</strong>}
          <p>{message}</p>
          {children}
          {detail && (
            <details className="card-feedback-detail">
              <summary>Technical detail</summary>
              <p>{detail}</p>
            </details>
          )}
        </div>
        {hasActions && (
          <div className="card-feedback-actions">
            {action && (
              <Button type="button" variant={tone === 'error' ? 'secondary' : 'tertiary'} onClick={action.onClick} disabled={action.disabled}>
                {action.label}
              </Button>
            )}
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}
