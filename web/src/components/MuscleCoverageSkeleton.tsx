import { Skeleton } from './ui/Skeleton';
import { SkeletonText } from './ui/SkeletonText';

const NAMES = ['52px', '60px', '56px', '78px', '64px', '58px', '70px'];

/// The Muscles page under its heading: four totals, the body map and the list of muscles. Drawn while
/// the page's code arrives (ViewSkeleton.tsx) and again while its figures are read, so the two waits
/// look like one. Styled in ViewSkeleton.css.
export function MuscleCoverageSkeleton() {
  return <>
    <div className="view-skeleton-figures" aria-hidden="true">
      {[0, 1, 2, 3].map(index => <span key={index} className="view-skeleton-figure"><Skeleton /><Skeleton /></span>)}
    </div>
    <div className="view-skeleton-muscle-grid" aria-hidden="true">
      <div className="view-skeleton-card view-skeleton-map">
        <Skeleton className="view-skeleton-section-title" />
        <div className="view-skeleton-bodies"><Skeleton /><Skeleton /></div>
      </div>
      <div className="view-skeleton-card view-skeleton-breakdown">
        <Skeleton className="view-skeleton-section-title" />
        <SkeletonText name="96%" note="64%" />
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
  </>;
}
