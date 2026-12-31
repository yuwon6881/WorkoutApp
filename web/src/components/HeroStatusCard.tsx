import type { ReactNode } from 'react';
import { Button } from './ui/Button';
import { HeroTitle } from './HeroTitle';
import { InlineError } from './ui/InlineError';
import { UpdatingLine } from './ui/UpdatingLine';
import './NextWorkoutHero.css';

interface HeroStatusCardProps {
  ariaLabel: string;
  variant?: string;
  statusClass?: string;
  statusLabel: string;
  programBadge?: string;
  programBadgeTitle?: string;
  title: string;
  description: string;
  actionLabel: string;
  actionVariant?: 'primary' | 'secondary';
  onAction: () => void;
  /** An action that comes before the main one, such as passing a rest day. */
  leadingAction?: ReactNode;
  error?: string;
}

/// Overview's hero when there is no workout to start: a state, one sentence and the way on.
export function HeroStatusCard({
  ariaLabel,
  variant,
  statusClass = '',
  statusLabel,
  programBadge,
  programBadgeTitle,
  title,
  description,
  actionLabel,
  actionVariant = 'secondary',
  onAction,
  leadingAction,
  error
}: HeroStatusCardProps) {
  return (
    <section className={`panel next-workout-hero ${variant ?? ''}`.trim()} aria-label={ariaLabel}>
      <UpdatingLine />
      <div className="hero-eyebrow">
        <span className={`hero-status-pill ${statusClass}`.trim()}>
          {statusLabel}
        </span>
        {programBadge && (
          <span className="hero-program-pill" title={programBadgeTitle ?? programBadge}>
            {programBadge}
          </span>
        )}
      </div>

      <div className="hero-body">
        <div className="hero-meta-col">
          <HeroTitle name={title} />
          <p className="hero-description">{description}</p>
        </div>
      </div>

      <div className="hero-footer">
        {leadingAction}
        <Button variant={actionVariant} className="hero-action-btn" onClick={onAction}>
          {actionLabel}
        </Button>
      </div>
      {error && <InlineError className="hero-error">{error}</InlineError>}
    </section>
  );
}
