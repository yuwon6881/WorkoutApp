import { useMemo } from 'react';
import { AlertTriangle, Clock3, Dumbbell, Layers, RefreshCw, RotateCcw, Trophy, WifiOff } from 'lucide-react';
import type { Exercise, Preferences, Session, SessionExercise } from '../types';
import type { FinishSync } from '../lib/backgroundSyncRetry';
import { getSessionMuscleCredits } from '../lib/sessionMuscles';
import { duration, showVolume } from '../lib/training';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { Modal } from './ui/Modal';
import { ProgramExerciseChanges } from './ProgramExerciseChanges';
import { SessionExerciseList } from './SessionExerciseList';
import { SessionMuscleStrip } from './SessionMuscleStrip';
import { useSessionDetail } from './useSessionDetail';
import './SessionDetail.css';

/// A finished workout. Straight after Finish it opens as the session's result; from history it is
/// the same summary without the celebration. A history row opens it at once from its summary, and
/// the exercises fill in when the full session arrives.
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
  const muscles = useMemo(
    () => loading || catalogLoading ? null : getSessionMuscleCredits(session.exercises, exercises),
    [loading, catalogLoading, session.exercises, exercises]
  );
  const skipped = session.exercises.filter(exercise => !exercise.sets.some(set => set.done));
  const prCount = session.prCount ?? 0;
  const when = new Date(session.startedAt).toLocaleString('en', {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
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

  return <Modal title={session.name} onClose={onClose} wide>
    <div className="modal-body session-summary">
      <header className={`session-summary-hero${justFinished ? ' celebrate' : ''}`}>
        <div className="session-summary-top">
          <span className="session-summary-icon" aria-hidden="true"><Trophy size={22} /></span>
          <div className="session-summary-heading">
            <p className="session-summary-kicker">{session.active ? 'Workout in progress' : justFinished ? 'Workout complete' : 'Completed workout'}</p>
            <p className="session-summary-when">{when}</p>
          </div>
        </div>
        {sync && <SyncNote sync={sync} onReview={onReviewSync} />}
        {/* No records is not news: the tile appears only when the workout set one. */}
        <dl className={`session-summary-stats${prCount > 0 ? '' : ' no-records'}`}>
          <div><dt><Clock3 size={14} aria-hidden="true" />Duration</dt><dd>{duration(session)}<small>min</small></dd></div>
          <div><dt><Layers size={14} aria-hidden="true" />Working sets</dt><dd>{session.completedSets}</dd></div>
          <div><dt><Dumbbell size={14} aria-hidden="true" />Volume</dt><dd>{showVolume(session.volumeKg, unit)}</dd></div>
          {prCount > 0 && <div className="has-records">
            <dt><Trophy size={14} aria-hidden="true" />Personal bests</dt><dd>{prCount}</dd>
          </div>}
        </dl>
      </header>

      {!!session.programUpdates?.length && <section className="session-section" aria-label="Program updated">
        <h3>Program updated</h3>
        <ProgramExerciseChanges edits={session.programUpdates} />
      </section>}

      {error ? (
        <CardFeedback title="Exercises unavailable" message={error} action={{ label: 'Retry', onClick: retry }} />
      ) : <>
        <SessionMuscleStrip summary={muscles} loading={loading || catalogLoading} />
        <SessionExerciseList exercises={session.exercises} unit={unit} loading={loading} onExercise={onExercise ? handleOpenExercise : undefined} />
      </>}

      {skipped.length > 0 && <p className="session-summary-skipped">
        Not logged: {skipped.map(exercise => exercise.name).join(', ')}
      </p>}
      {session.note && <p className="note-block">{session.note}</p>}
    </div>
    <div className={`modal-actions${onRepeat ? '' : ' dismiss-only'}`}>
      {onRepeat && <Button variant="secondary" onClick={onRepeat}><RotateCcw size={15} aria-hidden="true" />Do this workout again</Button>}
      <Button variant="primary" onClick={onClose}>Done</Button>
    </div>
  </Modal>;
}

/// Where a finish saved on this device stands. A refusal is an alert with a way to the workout,
/// since nothing else reaches a finished workout that is still waiting to be saved.
function SyncNote({ sync, onReview }: { sync: FinishSync; onReview?: () => void }) {
  if (sync.kind === 'failed') return <div className="session-summary-sync failed" role="alert">
    <AlertTriangle size={15} aria-hidden="true" />
    <span>Not saved yet: {sync.message}</span>
    {onReview && <Button variant="tertiary" onClick={onReview}>Open workout</Button>}
  </div>;
  return <p className="session-summary-sync" role="status">
    {sync.kind === 'retrying' ? <RefreshCw size={15} aria-hidden="true" /> : <WifiOff size={15} aria-hidden="true" />}
    <span>{sync.kind === 'retrying'
      ? 'Finished on this device. The server did not answer; trying again.'
      : 'Finished on this device. Waiting to sync.'}</span>
  </p>;
}
