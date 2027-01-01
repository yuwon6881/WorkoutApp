import { useMemo, useState } from 'react';
import { RotateCcw, Trophy, WifiOff } from 'lucide-react';
import type { Exercise, Preferences, Session, SessionExercise } from '../types';
import type { FinishSync } from '../lib/backgroundSyncRetry';
import { getSessionMuscleCredits, sessionExercisesNotTraining } from '../lib/sessionMuscles';
import { duration, showVolume } from '../lib/training';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { FigureRow } from './ui/Figure';
import { LiftLoader } from './ui/LiftLoader';
import { Modal } from './ui/Modal';
import { Skeleton } from './ui/Skeleton';
import { DayMuscles } from './DayMuscles';
import { DayMusclesSkeleton } from './DayMusclesSkeleton';
import { ProgramExerciseChanges } from './ProgramExerciseChanges';
import { SessionExerciseList } from './SessionExerciseList';
import { useSessionDetail } from './useSessionDetail';
import './SessionDetail.css';

/// A finished workout. Straight after Finish it opens as the session's result; from history it is
/// the same summary without the celebration. A history row opens it at once from its summary, and
/// the exercises fill in when the full session arrives. It reads as the preview before Start does: its
/// size beside the body it trained, whose muscles can be pressed to find the exercises behind them.
export function SessionDetail({ session: initial, preferences, exercises = [], catalogLoading = false, justFinished = false, sync = null, onReviewSync, onClose, onExercise, onRepeat }: {
  session: Session;
  preferences: Preferences;
  exercises?: Exercise[];
  /** The library decides which muscles an exercise trains; until it arrives the muscles wait. */
  catalogLoading?: boolean;
  justFinished?: boolean;
  /** A finish saved on this device that has not reached the server yet, and why. */
  sync?: FinishSync | null;
  /** Opens the workout so a finish the server refused can be reviewed and sent again. */
  onReviewSync?: () => void;
  onClose: () => void;
  onExercise?: (id: string) => void;
  /** Offered only for a saved standalone workout while nothing is open; it opens the usual preview. */
  onRepeat?: () => void;
}) {
  const { session, loading, error, retry } = useSessionDetail(initial);
  const unit = preferences.unit;
  const [selectedMuscle, setSelectedMuscle] = useState<string | null>(null);
  const muscles = useMemo(
    () => loading || catalogLoading ? null : getSessionMuscleCredits(session.exercises, exercises),
    [loading, catalogLoading, session.exercises, exercises]
  );
  const logged = useMemo(() => session.exercises.filter(exercise => exercise.sets.some(set => set.done)), [session.exercises]);
  const dimmed = useMemo(() => sessionExercisesNotTraining(logged, selectedMuscle, exercises), [logged, selectedMuscle, exercises]);
  const skipped = session.exercises.filter(exercise => !exercise.sets.some(set => set.done));
  const prCount = session.prCount ?? 0;
  const when = new Date(session.startedAt).toLocaleString('en', {
    weekday: 'short', month: 'short', day: 'numeric', ...(session.outline ? {} : { hour: 'numeric', minute: '2-digit' })
  });

  const handleOpenExercise = (exercise: SessionExercise) => {
    if (!onExercise) return;
    if (exercise.exerciseId) {
      onExercise(exercise.exerciseId);
      return;
    }
    const match = exercises.find(candidate =>
      candidate.name.toLowerCase() === exercise.name.toLowerCase() ||
      candidate.aliases.some(alias => alias.toLowerCase() === exercise.name.toLowerCase())
    );
    if (match) {
      onExercise(match.id);
    } else {
      onExercise(exercise.name);
    }
  };

  // A calendar day opens before any of its figures are known.
  const unread = session.outline && (error ? '—' : <Skeleton className="session-summary-unread" />);
  const figures = <FigureRow className="session-summary-stats" label="Workout summary" items={[
    { label: 'Duration', value: unread || `${duration(session)} min` },
    { label: session.completedSets === 1 ? 'Set' : 'Sets', value: unread || String(session.completedSets) },
    { label: 'Volume', value: unread || showVolume(session.volumeKg, unit) }
  ]} />;

  return <Modal title={session.name} onClose={onClose} wide>
    <div className={`modal-body session-summary${justFinished ? ' celebrate' : ''}`}>
      <header className="session-summary-hero">
        <div className="session-summary-heading">
          <p className="session-summary-kicker">{session.active ? 'Workout in progress' : justFinished ? 'Workout complete' : 'Completed workout'}</p>
          <p className="session-summary-when">{when}</p>
        </div>
        {/* No records is not news: the line appears only when the workout set one. */}
        {prCount > 0 && <p className="session-summary-bests">
          <Trophy size={16} aria-hidden="true" />{prCount} personal {prCount === 1 ? 'best' : 'bests'}
        </p>}
        {sync && <SyncNote sync={sync} onReview={onReviewSync} />}
      </header>

      {/* Nothing logged trains nothing, so its figures wait for no outline of a body. */}
      {error || (!muscles && session.completedSets === 0 && !session.outline) ? figures
        : muscles ? <DayMuscles lead={figures} summary={muscles} logged selectedMuscle={selectedMuscle} onMuscleSelect={setSelectedMuscle} />
          : <div role="status" aria-busy="true" aria-label="Loading muscles worked"><DayMusclesSkeleton lead={figures} /></div>}

      {!!session.programUpdates?.length && <section className="session-section" aria-label="Program updated">
        <h3>Program updated</h3>
        <ProgramExerciseChanges edits={session.programUpdates} />
      </section>}

      {error ? (
        <CardFeedback title="Exercises unavailable" message={error} action={{ label: 'Retry', onClick: retry }} />
      ) : <SessionExerciseList exercises={logged} library={exercises} unit={unit} loading={loading}
        selectedMuscle={selectedMuscle} dimmed={dimmed} onExercise={onExercise ? handleOpenExercise : undefined} />}

      {skipped.length > 0 && <p className="session-section-note">
        Not logged: {skipped.map(exercise => exercise.name).join(', ')}
      </p>}
      {session.note && <section className="session-section" aria-label="Workout note">
        <h3>Note</h3>
        <p className="session-summary-note">{session.note}</p>
      </section>}
    </div>
    <div className={`modal-actions${onRepeat ? '' : ' dismiss-only'}`}>
      {onRepeat && <Button variant="secondary" onClick={onRepeat}><RotateCcw size={15} aria-hidden="true" />Repeat workout</Button>}
      <Button variant="primary" onClick={onClose}>Done</Button>
    </div>
  </Modal>;
}

/// Where a finish saved on this device stands. A refusal is an alert with a way to the workout,
/// since nothing else reaches a finished workout that is still waiting to be saved.
function SyncNote({ sync, onReview }: { sync: FinishSync; onReview?: () => void }) {
  if (sync.kind === 'failed') return <CardFeedback className="session-summary-sync-failed" title="Not saved yet" message={sync.message}
    action={onReview ? { label: 'Open workout', onClick: onReview } : undefined} />;
  return <p className={`session-summary-sync is-${sync.kind}`} role="status">
    {sync.kind === 'retrying' ? <LiftLoader size="sm" /> : <WifiOff size={15} aria-hidden="true" />}
    <span>{sync.kind === 'retrying'
      ? 'Finished on this device. Trying to sync again.'
      : 'Finished on this device. Waiting to sync.'}</span>
  </p>;
}
