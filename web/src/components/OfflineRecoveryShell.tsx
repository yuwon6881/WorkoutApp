import type { ReactNode } from 'react';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { completedSets, plannedSets } from '../lib/training';
import { OfflineStatus } from './OfflineStatus';
import { Button } from './ui/Button';
import './OfflineRecoveryShell.css';

interface OfflineRecoveryShellProps {
  recovery: WorkoutRecoveryRecord;
  offline: boolean;
  training: boolean;
  /** Finished here and waiting to sync, so there is a summary to read rather than sets to log. */
  finished: boolean;
  onOpenWorkout: () => void;
  onReconnect: () => Promise<void>;
  workoutContent: ReactNode;
  children?: ReactNode;
}

/// A workout saved on this device with nothing else saved to open around it: only a device that lost
/// its launch summary gets here. Everywhere else the app opens as usual (app/useApp.ts).
export function OfflineRecoveryShell({ recovery, offline, training, finished, onOpenWorkout, onReconnect, workoutContent, children }: OfflineRecoveryShellProps) {
  const done = completedSets(recovery.draft).length;
  const planned = plannedSets(recovery.draft);

  return (
    <div className="app-shell recovery-shell">
      <main className="recovery-main">
        {training ? workoutContent : (
          <section className="recovery-saved" aria-labelledby="recovery-workout-title">
            <img src="/favicon.svg" alt="" />
            <h1 id="recovery-workout-title">{recovery.draft.name}</h1>
            <p>{finished ? 'Finished. Syncs when you’re back online.' : `${planned > 0 ? `${done} of ${planned}` : done} sets done. Saved on this device.`}</p>
            <Button variant="primary" onClick={onOpenWorkout}>{finished ? 'View summary' : 'Resume workout'}</Button>
            {offline && <OfflineStatus onRetry={onReconnect} />}
          </section>
        )}
      </main>
      {children}
    </div>
  );
}
