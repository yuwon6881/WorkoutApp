import { Skeleton } from './ui/Skeleton';
import { SkeletonText } from './ui/SkeletonText';

const NAMES = ['72%', '58%', '84%', '66%', '50%', '76%'];
const NOTES = ['46%', '54%', '38%', '50%', '42%', '34%'];

/// Library rows while the exercises are read: the muscle thumbnail, the name and its last set, drawn
/// as Exercises.css draws the real card.
export function ExerciseCardsSkeleton({ count, className = '' }: { count: number; className?: string }) {
  return (
    <div className={`exercise-cards-skeleton ${className}`.trim()} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="exercise-card-skeleton">
          <Skeleton className="exercise-card-skeleton-thumb" />
          <SkeletonText name={NAMES[index % NAMES.length]} note={NOTES[index % NOTES.length]} />
        </div>
      ))}
    </div>
  );
}
