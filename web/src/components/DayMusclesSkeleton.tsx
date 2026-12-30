import type { ReactNode } from 'react';
import { Skeleton } from './ui/Skeleton';
import './WorkoutFigure.css';
import './DayMuscles.css';
import './DayMusclesSkeleton.css';

const MUSCLE_ROWS = ['62%', '48%', '56%', '40%', '50%', '44%'];

/// The outline of DayMuscles.tsx while the exercises behind it are read, built from its own classes so
/// the body and its list land where they were drawn. A finished workout's figures are known before its
/// exercises are, so [lead] can be the real ones. The caller says what is loading.
export function DayMusclesSkeleton({ lead }: { lead: ReactNode }) {
  return (
    <div className="day-muscles">
      <div className="day-muscles-plan">
        {lead}
        <div className="workout-figure" aria-hidden="true">
          <Skeleton className="day-muscles-skeleton-body" /><Skeleton className="day-muscles-skeleton-body" />
        </div>
        <div className="day-muscles-key" aria-hidden="true">
          <div className="day-muscles-heading"><h3>Muscles worked</h3><span>Sets</span></div>
          <div className="day-muscles-list">
            {MUSCLE_ROWS.map(width => <div key={width} className="day-muscle-row day-muscles-skeleton-row">
              <Skeleton className="day-muscles-skeleton-name" style={{ width }} />
              <span className="day-muscle-share" />
            </div>)}
          </div>
        </div>
      </div>
    </div>
  );
}
