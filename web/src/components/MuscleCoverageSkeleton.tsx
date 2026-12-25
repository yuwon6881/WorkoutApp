import { Suspense, type ComponentType } from 'react';
import { MUSCLE_BREAKDOWN_NOTE } from '../lib/muscleBreakdownNote';
import type { BodySide } from '../lib/muscleFocus';
import { BODY_MAP_VIEW_BOX, SILHOUETTE } from './bodyMapSilhouette';
import { Skeleton } from './ui/Skeleton';

const NAMES = ['52px', '60px', '56px', '78px', '64px', '58px', '70px'];

const TOTALS = ['Workouts', 'Total sets', 'Trained groups', 'Top muscle'];
const SIDES: { side: BodySide; label: string }[] = [{ side: 'front', label: 'Front' }, { side: 'back', label: 'Back' }];

/// The Muscles page under its heading: four totals, the body map and the list of muscles. Drawn while
/// the page's code arrives (ViewSkeleton.tsx) and again while its figures are read, so the two waits
/// look like one. Words that never change are written; only what the figures decide is a bar. The figure is the real one: its outline is always here, while `plates` may still be
/// arriving with the page's code. Styled in ViewSkeleton.css.
export function MuscleCoverageSkeleton({ plates: Plates }: { plates: ComponentType<{ side: BodySide }> }) {
  return <>
    <div className="view-skeleton-figures" aria-hidden="true">
      {TOTALS.map(label => <span key={label} className="view-skeleton-figure"><Skeleton />{label}</span>)}
    </div>
    <div className="view-skeleton-muscle-grid" aria-hidden="true">
      <div className="view-skeleton-card view-skeleton-map">
        <div className="section-heading">
          <h2>Anatomy map</h2>
          <Skeleton className="view-skeleton-legend" />
        </div>
        <div className="view-skeleton-bodies">
          {SIDES.map(({ side, label }) => (
            <div key={side} className="view-skeleton-anatomy">
              <span>{label}</span>
              <svg viewBox={BODY_MAP_VIEW_BOX} focusable="false">
                <path className="view-skeleton-skin" d={SILHOUETTE} />
                <Suspense fallback={null}><Plates side={side} /></Suspense>
              </svg>
            </div>
          ))}
        </div>
        <Skeleton className="view-skeleton-map-detail" />
      </div>
      <div className="view-skeleton-card view-skeleton-breakdown">
        <div className="section-heading"><div><h2>Muscle breakdown</h2><p>{MUSCLE_BREAKDOWN_NOTE}</p></div></div>
        <div className="view-skeleton-muscles">
          <Skeleton className="view-skeleton-muscle-group" />
          {NAMES.map(width => (
            <div key={width} className="view-skeleton-muscle">
              <Skeleton className="view-skeleton-muscle-thumb" />
              <span>
                <Skeleton className="view-skeleton-muscle-name" style={{ width }} />
                <Skeleton className="view-skeleton-muscle-bar" />
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  </>;
}
