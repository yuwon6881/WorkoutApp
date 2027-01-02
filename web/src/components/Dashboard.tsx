import { useState, type ComponentProps } from 'react';
import type { Bootstrap, Session } from '../types';
import { NextWorkoutHero } from './NextWorkoutHero';
import type { WaitingWorkout } from './WaitingWorkoutHero';
import { TrainingCalendar, WorkoutHistory } from '../app/lazyViews';
import './Dashboard.css';
import { CalendarCardSkeleton } from './CalendarCardSkeleton';
import { HistoryRowsSkeleton, RecentWorkoutsSkeleton } from './RecentWorkoutsSkeleton';
import { Modal } from './ui/Modal';

/** Overview shows the latest few workouts; the whole history opens in a sheet over it. */
const RECENT_WORKOUTS = 3;

interface DashboardProps {
  data: Bootstrap;
  /** The local date, so the day and its week are drawn again when it ends while the app stays open. */
  today?: string;
  unconfirmed?: boolean;
  onProgram: () => void;
  onResume: () => void;
  onSession: (s: Session) => void;
  onChanged: () => Promise<void>;
  /** Changes what the app holds, for what the server answered to a change made here. */
  onData?: (update: (current: Bootstrap) => Bootstrap) => void;
  onExercise?: (id: string) => void;
  onStart?: (templateId: string) => void;
  /** A workout finished on this device that the server does not have yet. */
  waiting?: WaitingWorkout | null;
}

export function Dashboard({
  data,
  unconfirmed = false,
  onProgram,
  onResume,
  onSession,
  onExercise,
  onChanged,
  onData,
  onStart,
  waiting = null
}: DashboardProps) {
  const readVersion = data.resourceVersions?.history ?? data.history;

  const program = data.activeProgram;
  const unit = data.preferences.unit;

  return (
    <>
      <div className="page-heading dashboard-heading">
        <div>
          <h1 data-page-heading tabIndex={-1}>Overview</h1>
          <p className="dashboard-date-subtitle">
            {new Date().toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric' })}
          </p>
        </div>
      </div>

      <div className="overview-hero-calendar-grid">
        <div className="overview-main-column">
          <NextWorkoutHero
            data={data}
            unconfirmed={unconfirmed}
            onStart={onStart ?? (() => onProgram())}
            onResume={onResume}
            onProgram={onProgram}
            onChanged={onChanged}
            onData={onData}
            waiting={waiting}
          />
        </div>
        <div className="overview-calendar-column">
          <TrainingCalendar
            placeholder={<CalendarCardSkeleton label="Loading training overview" />}
            onSession={onSession}
            program={program}
            refreshKey={data.resourceVersions?.history ?? data.history}
            activeWorkoutId={data.activeWorkout?.id ?? null}
            accountId={data.account.id}
            unconfirmed={unconfirmed}
          />
        </div>
      </div>

      <OverviewHistory
        initial={data.historyDeferred ? undefined : data.history}
        accountId={data.account.id}
        refreshKey={readVersion}
        unconfirmed={unconfirmed}
        unit={unit}
        onSession={onSession}
        onStart={onProgram}
        onExercise={onExercise}
        onDeleted={onChanged}
      />
    </>
  );
}

/// The latest workouts, and all of them in a sheet. The sheet is opened here, so the rest of Overview is
/// not drawn again for it.
function OverviewHistory(history: Omit<ComponentProps<typeof WorkoutHistory>, 'placeholder' | 'recent' | 'embedded'>) {
  const [showAll, setShowAll] = useState(false);
  return <>
    <WorkoutHistory {...history} placeholder={<RecentWorkoutsSkeleton count={RECENT_WORKOUTS} />}
      recent={{ count: RECENT_WORKOUTS, onShowAll: () => setShowAll(true) }} />
    {showAll && (
      <Modal title="Workout history" wide className="history-sheet" onClose={() => setShowAll(false)}>
        <div className="modal-body">
          <WorkoutHistory {...history} placeholder={<HistoryRowsSkeleton />} embedded />
        </div>
      </Modal>
    )}
  </>;
}
