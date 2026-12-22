import { CountUp } from './ui/CountUp';
import './ProgressPanels.css';
import { calendarWeekLabel, type CalendarWeekSummary } from '../lib/calendarWeekSummary';

/// One weekly total: a short label over its value. Sets are working sets and time excludes pauses,
/// as everywhere else in the app.

interface WeekStatProps {
  label: string;
  value: number | null;
  unit?: string;
}

function WeekStat({ label, value, unit }: WeekStatProps) {
  return (
    <div className="stat-card progress-stat-card">
      <span className="stat-label-text">{label}</span>
      <div className="stat-card-value">
        <strong>
          {value === null ? '—' : <CountUp value={value} />}
          {value !== null && unit && <>{' '}<small className="stat-unit">{unit}</small></>}
        </strong>
      </div>
    </div>
  );
}

export function ProgressStats({ week }: { week: CalendarWeekSummary | null }) {
  const totals = week?.totals;
  return (
    <div className="stats-grid progress-stats" role="region" aria-label="Training statistics">
      <WeekStat label="Workouts" value={totals?.sessions ?? null} />
      <WeekStat label="Sets" value={totals?.workingSets ?? null} />
      <WeekStat label="Time" value={totals?.trainingMinutes ?? null} unit="min" />
      {/* The calendar header shows the range; this keeps it with the totals for screen readers. */}
      <small className="sr-only" aria-live="polite">
        {week ? `${calendarWeekLabel(week.from, week.to)} · Completed workouts` : 'Weekly totals'}
      </small>
    </div>
  );
}
