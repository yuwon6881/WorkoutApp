import { Clock3, Trophy } from 'lucide-react';
import type { SessionExercise, Unit } from '../types';
import { recordLabel } from '../lib/livePr';
import { useTrackRir } from '../lib/trackRir';
import { setSummary } from '../lib/workoutLogging';
import { EffortText } from './ui/EffortText';
import './SessionExerciseList.css';

/// The sets ticked off for one exercise, in the order they were done.
export function LoggedSetList({ exercise, unit }: { exercise: SessionExercise; unit: Unit }) {
  const trackRir = useTrackRir();
  const done = exercise.sets.filter(set => set.done);
  return <ol className="session-summary-sets">
    {done.map((set, index) => {
      const number = done.slice(0, index + 1).filter(item => item.warmup === set.warmup).length;
      const isTimed = set.durationSeconds != null;
      return <li key={set.id} className={`${set.warmup ? 'is-warmup' : ''}${set.isPr ? ' pr-set-row' : ''}`.trim() || undefined}>
        <span className="session-set-label">{set.warmup ? `Warm-up ${number}` : `Set ${number}`}</span>
        <span className="session-set-target">
          {isTimed && <Clock3 size={13} aria-hidden="true" className="session-set-timer-icon" />}
          <strong>{setSummary(exercise, set, unit)}</strong>
          {/* The exercise's own line gives the figures, so its set carries the trophy alone. */}
          {set.isPr && <span className="pr-set-tag" title={recordLabel(exercise, set)}>
            <Trophy size={14} aria-hidden="true" />
            <span className="sr-only">{recordLabel(exercise, set)}</span>
          </span>}
        </span>
        <div className="session-set-tags">
          {trackRir && <EffortText rir={set.rir} rpe={set.rpe} className="session-set-effort" />}
        </div>
      </li>;
    })}
  </ol>;
}
