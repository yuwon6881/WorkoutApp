import { Skeleton } from './ui/Skeleton';
import { SkeletonText } from './ui/SkeletonText';
import './ExerciseDetailSkeleton.css';

/// The Progress tab while its history is read: the two selects, the chart card with its value, and the
/// record tiles, with the rep maxes beside the chart where the dialog is wide enough. It takes the room
/// the tab will, so the dialog opens at its size: `empty` is an exercise known to have nothing logged.
export function ExerciseProgressSkeleton({ empty = false }: { empty?: boolean }) {
  if (empty) return <div role="status" aria-label="Loading exercise details"><Skeleton className="detail-loading-empty" /></div>;
  return (
    <div className="detail-loading" role="status" aria-label="Loading exercise details">
      <div className="detail-loading-selects" aria-hidden="true"><Skeleton /><Skeleton /></div>
      <div className="exercise-chart" aria-hidden="true">
        <SkeletonText name="32%" note="46%" />
        <Skeleton className="detail-loading-value" />
        <div className="detail-loading-plot">{[0, 1, 2, 3].map(line => <span key={line} />)}<Skeleton /></div>
      </div>
      <div className="detail-loading-aside" aria-hidden="true">
        {[0, 1, 2, 3, 4].map(row => <SkeletonText key={row} name="64%" note={null} />)}
      </div>
      <div className="detail-loading-records" aria-hidden="true">{Array.from({ length: 7 }, (_, tile) => <Skeleton key={tile} />)}</div>
    </div>
  );
}

/// The History tab while its first page is read: a day, its set count, and its sets.
export function ExerciseHistorySkeleton() {
  return (
    <div className="exercise-history-days" role="status" aria-label="Loading exercise history">
      {[3, 2].map((sets, day) => (
        <div key={day} className="exercise-history-day" aria-hidden="true">
          <div className="exercise-history-day-head"><SkeletonText name="42%" note={null} /></div>
          <div className="exercise-history-loading-card">
            {Array.from({ length: sets }, (_, index) => (
              <span key={index}><Skeleton className="skeleton-circle" /><SkeletonText name={index % 2 ? '34%' : '40%'} note={null} /></span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
