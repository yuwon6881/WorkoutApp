import { CalendarDays, Clock3 } from 'lucide-react';
import type { Exercise, ExerciseHistoryRow, ExerciseHistorySet, Unit } from '../types';
import { showActualRir } from '../lib/training';
import { useTrackRir } from '../lib/trackRir';
import { setSummary } from '../lib/workoutLogging';
import { getRirColorClass } from './ui/RpeControl';

export type HistoryDay = {
  dateKey: string;
  label: string;
  sets: ExerciseHistorySet[];
};

/// Labels the day the group is keyed on. `row.date` is the day the server dates the workout (the
/// day it started); reading `finishedAt` in the browser's zone could name a different day than the
/// one the sets are grouped under, such as a workout finished after midnight.
function formatHistoryDate(row: ExerciseHistoryRow) {
  return new Date(`${row.date}T12:00:00`).toLocaleDateString('en', {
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

/// Months of the grouped days, newest first, so a long history can be skimmed.
export function groupDaysByMonth(days: HistoryDay[]): { key: string; label: string; days: HistoryDay[] }[] {
  const months: { key: string; label: string; days: HistoryDay[] }[] = [];
  for (const day of days) {
    const key = day.dateKey.slice(0, 7);
    if (months.at(-1)?.key !== key) {
      months.push({ key, label: new Date(`${key}-01T12:00:00`).toLocaleDateString('en', { month: 'long', year: 'numeric' }), days: [] });
    }
    months.at(-1)!.days.push(day);
  }
  return months;
}

function effortNumericRir(rir: string | null | undefined, rpe: number | null): number | null {
  const text = rir?.trim();
  if (text) {
    if (text === '5+') return 5;
    const parsed = Number(text);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return rpe !== null ? Math.max(0, 10 - rpe) : null;
}

export function ExerciseHistory({ rows, exercise, unit }: {
  rows: ExerciseHistoryRow[];
  exercise: Pick<Exercise, 'id' | 'name' | 'loadModel' | 'weightBasis'>;
  unit: Unit;
}) {
  const trackRir = useTrackRir();
  const months = groupDaysByMonth(groupHistoryByDate(rows));
  return <div className="exercise-history-months">
    {months.map(month => <section key={month.key} className="exercise-history-month" aria-label={month.label}>
    {months.length > 1 && <h4 className="exercise-history-month-title">{month.label}</h4>}
    <div className="exercise-history-days">
    {month.days.map(day => {
      // Warm-ups are kept (they feed warm-up ramps) at the same row height as working sets, styled
      // quieter so the sets that carry progression and records lead at a glance.
      const warmups = day.sets.filter(set => set.warmup);
      const working = day.sets.filter(set => !set.warmup);
      return <section className="exercise-history-day" key={day.dateKey} aria-label={day.label}>
        <header className="exercise-history-day-head">
          <h5 className="exercise-history-date">
            <CalendarDays size={15} aria-hidden="true" className="exercise-history-date-icon" />
            <span>{day.label}</span>
          </h5>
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
              const effortClass = effort !== '—' ? getRirColorClass(effortNumericRir(set.rir, set.rpe)) : '';
              return <li key={set.id} className="exercise-history-set">
                <span className="exercise-history-set-number"><span className="sr-only">Set </span>{index + 1}</span>
                <span className="exercise-history-set-value">
                  {set.durationSeconds != null && <Clock3 size={13} aria-hidden="true" className="exercise-history-timer-icon" />}
                  <strong>{setSummary(exercise, set, unit)}</strong>
                </span>
                {trackRir && effort !== '—' && <span className={`exercise-history-set-effort ${effortClass}`.trim()}>{effort}</span>}
              </li>;
            })}
          </ol>
        </div>
      </section>;
    })}
    </div>
    </section>)}
  </div>;
}
