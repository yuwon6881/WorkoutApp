import type { ReactNode } from 'react';
import { Skeleton } from './ui/Skeleton';
import { SkeletonText } from './ui/SkeletonText';
import type { Tab } from '../app/useTabNavigation';
import { useSkeletonHandoff } from '../lib/skeletonHandoff';
import { ExerciseCardsSkeleton } from './ExerciseCardsSkeleton';
import { MuscleCoverageSkeleton } from './MuscleCoverageSkeleton';
import { OverviewLoadingContent } from './OverviewLoadingContent';
import './ViewSkeleton.css';

const times = (count: number, draw: (index: number) => ReactNode) => Array.from({ length: count }, (_, index) => draw(index));
const widths = (list: string[]) => (index: number) => list[index % list.length];

/// Drawn while a view's code or data arrives the first time it is opened. The page's name is already
/// known, so it is written; everything else is the real page's own cards and rows with bars where
/// their text goes, at the sizes the real ones have, so nothing moves when the content takes over.
export function ViewSkeleton({ label, view = 'overview', section = false }: {
  label: string;
  view?: Tab;
  /** One settings section is opening, which narrow windows show as a page of its own. */
  section?: boolean;
}) {
  useSkeletonHandoff();
  // The Overview is drawn exactly as the boot shell drew it, so the two frames never differ.
  if (view === 'overview') {
    return (
      <div className="view-skeleton-overview app-loading" role="status" aria-label={`Loading ${label}`}>
        <OverviewLoadingContent />
      </div>
    );
  }
  const Page = PAGES[view];
  return (
    <div className={`view-skeleton view-skeleton-${view} ${section ? 'on-section' : ''}`.trim()} role="status" aria-label={`Loading ${label}`}>
      <Page />
    </div>
  );
}

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="page-heading" aria-hidden="true"><h1>{title}</h1>{children}</div>;
}

function ExercisesPage() {
  return <>
    <Heading title="Exercises"><Skeleton className="view-skeleton-action" /></Heading>
    <div className="view-skeleton-filters" aria-hidden="true">
      <Skeleton className="view-skeleton-search" />
      <div className="view-skeleton-minor-filters">
        <Skeleton className="view-skeleton-filter" />
        <Skeleton className="view-skeleton-filter" />
      </div>
    </div>
    <div className="view-skeleton-chips" aria-hidden="true">
      {times(7, index => <Skeleton key={index} className="view-skeleton-chip" style={{ flexBasis: widths(['96px', '64px', '92px', '118px', '70px', '62px', '74px'])(index) }} />)}
    </div>
    <Skeleton className="view-skeleton-section-title" aria-hidden="true" />
    <ExerciseCardsSkeleton count={9} className="view-skeleton-cards" />
  </>;
}

function MusclesPage() {
  return <>
    <Heading title="Muscle coverage"><Skeleton className="view-skeleton-period" /></Heading>
    <MuscleCoverageSkeleton />
  </>;
}

function ProgramDay({ index }: { index: number }) {
  return (
    <div className="view-skeleton-day">
      <Skeleton className="view-skeleton-tick" />
      <SkeletonText name={widths(['22%', '26%', '20%'])(index)} note={widths(['44%', '38%', '48%'])(index)} />
    </div>
  );
}

function WorkoutsPage() {
  return <>
    {/* New is always there; Empty workout joins it only while no workout is open (Programs.tsx). */}
    <Heading title="Workouts"><Skeleton className="view-skeleton-action compact" /></Heading>
    <div className="view-skeleton-program-section" aria-hidden="true">
      <Skeleton className="view-skeleton-section-title" />
      <div className="view-skeleton-card view-skeleton-slot">
        <div className="view-skeleton-slot-head"><SkeletonText name="34%" note="22%" /><Skeleton className="view-skeleton-track" /></div>
        {times(3, index => <ProgramDay key={index} index={index} />)}
      </div>
    </div>
    <div className="view-skeleton-program-section" aria-hidden="true">
      <Skeleton className="view-skeleton-section-title" />
      <div className="view-skeleton-cards">
        <div className="view-skeleton-card view-skeleton-library-card"><SkeletonText name="30%" note="24%" /></div>
      </div>
      <div className="view-skeleton-cards view-skeleton-workouts">
        {times(2, index => (
          <div key={index} className="view-skeleton-card view-skeleton-library-card">
            <SkeletonText name="46%" note="30%" />
            {times(3, row => <SkeletonText key={row} name={widths(['62%', '74%', '54%'])(row + index)} note={null} />)}
          </div>
        ))}
      </div>
    </div>
  </>;
}

function ImportPage() {
  return <>
    <div className="page-heading" aria-hidden="true">
      <div className="view-skeleton-import-head"><Skeleton className="view-skeleton-back" /><h1>Import a program</h1></div>
    </div>
    <div className="view-skeleton-card view-skeleton-import view-skeleton-external" aria-hidden="true">
      <SkeletonText name="240px" note="72%" />
      {times(3, index => (
        <div key={index} className="view-skeleton-step">
          <Skeleton className="view-skeleton-tick" />
          <SkeletonText name={widths(['120px', '320px', '96px'])(index)} note={widths(['28%', '70%', '78%'])(index)} />
        </div>
      ))}
      <Skeleton className="view-skeleton-upload" />
    </div>
  </>;
}

function SettingsPage() {
  const name = widths(['64px', '70px', '48px', '132px', '82px', '70px', '122px']);
  return <>
    <Heading title="Settings" />
    <Skeleton className="view-skeleton-back view-skeleton-section-back" aria-hidden="true" />
    <div className="view-skeleton-card view-skeleton-account" aria-hidden="true">
      <Skeleton className="skeleton-circle" />
      <span><Skeleton /><Skeleton /><Skeleton /></span>
    </div>
    <div className="view-skeleton-settings-shell" aria-hidden="true">
      <div className="view-skeleton-settings-nav">
        {times(7, index => (
          <div key={index} className="view-skeleton-settings-item">
            <Skeleton className="view-skeleton-settings-icon" />
            <SkeletonText name={name(index)} note="96px" />
          </div>
        ))}
      </div>
      <div className="view-skeleton-sections">
        <SkeletonText name="180px" note="240px" />
        <div className="view-skeleton-card view-skeleton-settings-card">
          {times(3, index => (
            <div key={index} className="view-skeleton-settings-row">
              <SkeletonText name={widths(['28%', '34%', '24%'])(index)} note={widths(['46%', '38%', '52%'])(index)} />
              <Skeleton className="setting-row-skeleton-control" />
            </div>
          ))}
        </div>
      </div>
    </div>
  </>;
}

const PAGES: Record<Exclude<Tab, 'overview'>, () => ReactNode> = {
  exercises: ExercisesPage, body: MusclesPage, program: WorkoutsPage, import: ImportPage, settings: SettingsPage
};
