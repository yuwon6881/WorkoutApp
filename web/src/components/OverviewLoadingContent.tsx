import { Skeleton } from './ui/Skeleton';
import { RecentWorkoutsSkeleton } from './RecentWorkoutsSkeleton';
import { CalendarCardSkeleton } from './CalendarCardSkeleton';

/** A phone shows the first three (skeletons.css), as the plan that replaces them does. */
const HERO_ROWS = 5;

/// Everything the Overview shows before its data arrives. The boot shell and the lazy view's
/// placeholder both draw exactly this (inside an `.app-loading` element), so the first frame and the
/// frame after it are identical and only the finished page differs. Its cards are marked
/// `is-placeholder`, or the second copy would play a real card's entrance (motion.css) and the
/// swap would show as a blink. It carries no CSS import: the
/// boot shell is rendered at build time and paints before any feature stylesheet has loaded, so its
/// shapes live in layout.css and skeletons.css.
export function OverviewLoadingContent() {
  return (
    <>
      <div className="page-heading dashboard-heading" aria-hidden="true">
        <div>
          <Skeleton className="skeleton-title" />
          <Skeleton className="skeleton-subtitle" />
        </div>
      </div>

      <div className="overview-hero-calendar-grid">
        <div className="overview-main-column">
          <section className="panel app-loading-quick-start is-placeholder" aria-hidden="true"><div className="skeleton-hero-layout">
            <div className="skeleton-hero-head">
              <Skeleton className="skeleton-hero-kicker" />
              <Skeleton className="skeleton-hero-title" />
              <Skeleton className="skeleton-hero-title short" />
              <Skeleton className="skeleton-hero-line" />
            </div>
            <Skeleton className="skeleton-hero-figure" />
            <div className="skeleton-hero-plan">
              {Array.from({ length: HERO_ROWS }, (_, row) => (
                <div key={row} className="skeleton-hero-row">
                  <Skeleton className="skeleton-hero-thumb" />
                  <Skeleton className="skeleton-hero-name" />
                </div>
              ))}
            </div>
            <Skeleton className="skeleton-hero-button" />
          </div></section>
        </div>

        <div className="overview-calendar-column">
          <CalendarCardSkeleton />
        </div>
      </div>

      <RecentWorkoutsSkeleton />
    </>
  );
}
