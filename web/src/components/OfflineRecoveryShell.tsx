import { useState, type ReactNode } from 'react';
import { CheckCircle2, CloudOff, Dumbbell, Layers, RefreshCw, WifiOff } from 'lucide-react';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { completedSets, plannedSets } from '../lib/training';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { LiftLoader } from './ui/LiftLoader';
import { WorkoutElapsed } from './WorkoutElapsed';
import './OfflineRecoveryShell.css';

interface OfflineRecoveryShellProps {
  recovery: WorkoutRecoveryRecord;
  loading: boolean;
  training: boolean;
  finishPending: boolean;
  onOpenWorkout: () => void;
  onReconnect: () => Promise<void>;
  workoutContent: ReactNode;
  children?: ReactNode;
}

/// Shown when the app has no confirmed account session (cold offline launch or unreachable server)
/// while a workout is saved on this device. Uses the same calm brand framing as StartupScreen so
/// mobile and desktop lifters see their saved progress clearly and can jump straight back in.
export function OfflineRecoveryShell({
  recovery,
  loading,
  training,
  finishPending,
  onOpenWorkout,
  onReconnect,
  workoutContent,
  children,
}: OfflineRecoveryShellProps) {
  const [reconnecting, setReconnecting] = useState(false);
  const done = completedSets(recovery.draft).length;
  const planned = plannedSets(recovery.draft);
  const exerciseCount = recovery.draft.exercises.length;
  const finishOp = recovery.operations.find(operation => operation.type === 'finish');
  const pendingCount = recovery.operations.length + (recovery.pendingStart ? 1 : 0);

  async function retryReconnect() {
    if (reconnecting) return;
    setReconnecting(true);
    try { await onReconnect(); }
    finally { setReconnecting(false); }
  }

  return (
    <div className="app-shell recovery-shell">
      <main className="recovery-main">
        <header className="recovery-brand">
          <img src="/favicon.svg" alt="" />
          <span>Workout</span>
        </header>

        <CardFeedback
          className="recovery-status-banner"
          tone="info"
          icon={WifiOff}
          message={loading
            ? 'Connecting. You can keep logging while we check your account.'
            : 'Your workout is saved on this device. Changes sync when you reconnect.'}
        />

        {training ? workoutContent : (
          <section className="panel recovery-card" aria-labelledby="recovery-workout-title">
            <div className="recovery-card-badges">
              <span className={`recovery-badge${finishPending ? ' is-finished' : recovery.conflict ? ' is-warning' : ''}`}>
                {finishPending ? <CheckCircle2 size={14} aria-hidden="true" /> : <CloudOff size={14} aria-hidden="true" />}
                {finishPending ? 'Waiting to sync' : recovery.conflict ? 'Needs review' : 'Saved on device'}
              </span>
              {pendingCount > 0 && !finishPending && (
                <span className="recovery-pending-pill">
                  {pendingCount === 1 ? '1 change pending' : `${pendingCount} changes pending`}
                </span>
              )}
            </div>

            <div className="recovery-card-copy">
              <h1 id="recovery-workout-title">{recovery.draft.name}</h1>
              <p>{finishPending ? 'Workout finished. Waiting to sync.' : 'Your workout is saved on this device.'}</p>
            </div>

            <dl className="recovery-card-stats" aria-label="Saved workout progress">
              <div>
                <dt><Layers size={14} aria-hidden="true" />Sets</dt>
                <dd>{planned > 0 ? `${done}/${planned}` : done}</dd>
              </div>
              <div>
                <dt><Dumbbell size={14} aria-hidden="true" />Exercises</dt>
                <dd>{exerciseCount}</dd>
              </div>
              <div>
                <dt>Elapsed</dt>
                <dd><WorkoutElapsed session={recovery.draft} finishedAt={finishOp?.finishedAt ?? null} /></dd>
              </div>
            </dl>

            <div className="recovery-card-actions">
              <Button variant="primary" className="full-width" onClick={onOpenWorkout}>
                {finishPending ? 'View workout' : 'Resume workout'}
              </Button>
              <Button variant="secondary" className="full-width" disabled={reconnecting || loading} aria-busy={reconnecting || loading} onClick={() => void retryReconnect()}>
                <RefreshCw size={16} className={reconnecting || loading ? 'spin' : undefined} aria-hidden="true" />
                Try to reconnect
              </Button>
            </div>
          </section>
        )}
      </main>
      {children}
    </div>
  );
}

export function OfflineWorkoutOpening() {
  return (
    <div className="panel recovery-card recovery-loading-card" role="status">
      <LiftLoader size="md" />
      <span>Opening your saved workout…</span>
    </div>
  );
}
