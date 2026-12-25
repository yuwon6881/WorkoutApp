import { Skeleton } from './ui/Skeleton';
import { SkeletonText } from './ui/SkeletonText';
import './ProgramOutlineSkeleton.css';

/// A program's weeks and their days while its outline is read, each day in the card it arrives in
/// (ProgramDayList.css).
export function ProgramOutlineSkeleton({ weeks }: { weeks: number }) {
  return (
    <div className="program-outline-skeleton" role="status" aria-label="Loading program">
      {Array.from({ length: weeks }, (_, week) => (
        <div key={week} aria-hidden="true">
          <Skeleton className="program-outline-skeleton-week" />
          {['30%', '24%', '34%'].map(name => <span key={name} className="program-outline-skeleton-day">
            <Skeleton className="program-outline-skeleton-badge" /><SkeletonText name={name} note="44%" />
          </span>)}
        </div>
      ))}
    </div>
  );
}
