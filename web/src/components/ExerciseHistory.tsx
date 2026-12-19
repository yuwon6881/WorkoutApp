import { Clock3 } from 'lucide-react';
import type { Exercise, ExerciseHistoryRow, ExerciseHistorySet, Unit } from '../types';
import { showActualRir } from '../lib/training';
import { useTrackRir } from '../lib/trackRir';
import { setSummary } from '../lib/workoutLogging';

type HistoryDay = {
  dateKey: string;
  label: string;
  sets: ExerciseHistorySet[];
};

function formatHistoryDate(row: ExerciseHistoryRow) {
  return new Date(row.finishedAt ?? `${row.date}T12:00:00`).toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

/// Groups history sessions by performed date (newest first) so every set appears as one flat line
/// directly under its date with no collapse/expand toggles or workout descriptions.
export function groupHistoryByDate(rows: ExerciseHistoryRow[]): HistoryDay[] {
  const days: HistoryDay[] = [];
  for (const row of rows) {
    const sets = row.sets ?? [];
    if (!sets.length) continue;
    const previous = days[days.length - 1];
    if (previous && previous.dateKey === row.date) {
      previous.sets = [...previous.sets, ...sets];
    } else {
      days.push({ dateKey: row.date, label: formatHistoryDate(row), sets: [...sets] });
    }
  }
  return days;
}

export function ExerciseHistory({ rows, exercise, unit }: {
  rows: ExerciseHistoryRow[];
  exercise: Pick<Exercise, 'id' | 'name' | 'loadModel' | 'weightBasis'>;
  unit: Unit;
}) {
  const trackRir = useTrackRir();
  const days = groupHistoryByDate(rows);
  return <div className="exercise-history-days">
    {days.map(day => {
      // Warm-ups are kept (they feed warm-up ramps) but read as quieter, shorter rows, so the
      // working sets that carry progression and records stand out.
      const warmups = day.sets.filter(set => set.warmup);
      const working = day.sets.filter(set => !set.warmup);
      return <section className="exercise-history-day" key={day.dateKey} aria-label={day.label}>
        <header className="exercise-history-day-head">
          <h4 className="exercise-history-date">{day.label}</h4>
          {working.length > 0 && <span className="exercise-history-day-count">
            {working.length} {working.length === 1 ? 'set' : 'sets'}
          </span>}
        </header>
        <div className="exercise-history-card">
          <ol className="exercise-history-set-list">
            {warmups.map((set, index) => <li key={set.id} className="exercise-history-set is-warmup">
              <span className="exercise-history-set-number"><span className="sr-only">Warm-up </span>W{index + 1}</span>
              <span className="exercise-history-set-value">
                {set.durationSeconds != null && <Clock3 size={13} aria-hidden="true" className="exercise-history-timer-icon" />}
                <strong>{setSummary(exercise, set, unit)}</strong>
              </span>
            </li>)}
            {working.map((set, index) => {
              const effort = showActualRir(set.rir, set.rpe);
              return <li key={set.id} className="exercise-history-set">
                <span className="exercise-history-set-number"><span className="sr-only">Set </span>{index + 1}</span>
                <span className="exercise-history-set-value">
                  {set.durationSeconds != null && <Clock3 size={13} aria-hidden="true" className="exercise-history-timer-icon" />}
                  <strong>{setSummary(exercise, set, unit)}</strong>
                </span>
                {trackRir && effort !== '—' && <span className="exercise-history-set-effort">{effort}</span>}
              </li>;
            })}
          </ol>
        </div>
      </section>;
    })}
  </div>;
}
