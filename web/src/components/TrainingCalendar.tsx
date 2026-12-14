import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import type { HistoryPage, ProgramSummary, Session, WorkoutActivityItem } from '../types';
import { localDate, weekDays } from '../lib/training';
import { loadSessionDetail } from '../lib/sessionDetailLoad';
import { prefetchView } from '../app/lazyViews';
import { ProgramWeekCompletion } from './ProgramWeekCompletion';
import { Button } from './ui/Button';
import './TrainingCalendar.css';
import './CalendarWeekRange.css';
import { TrainingCalendarWeek } from './TrainingCalendarWeek';
import { useCalendarActivity } from './useCalendarActivity';
import { calendarWeekRange, calendarWeekRelative, calendarWeekTotals, type CalendarWeekSummary } from '../lib/calendarWeekSummary';
import { ProgressStats } from './ProgressPanels';
import {InlineError} from './ui/InlineError';

const loadMonthSheet = () => import('./CalendarMonthSheet');
const CalendarMonthSheet = lazy(() => loadMonthSheet().then(module => ({ default: module.CalendarMonthSheet })));

interface TrainingCalendarProps {
  onSession: (s: Session) => void;
  program: ProgramSummary | null;
  refreshKey: string | HistoryPage;
  activeWorkoutId: string | null;
  accountId: string;
  unconfirmed?: boolean;
}

export function TrainingCalendar({ onSession, program, refreshKey, activeWorkoutId, accountId, unconfirmed = false }: TrainingCalendarProps) {
  const [offset, setOffset] = useState(0);
  const days = weekDays(offset);
  const [sheetOpen, setSheetOpen] = useState(false);
  const weekFrom = localDate(days[0]);
  const weekTo = localDate(days[6]);
  const today = localDate(new Date());
  const { items: calendar, loading: initialLoading, error: readError } = useCalendarActivity({
    offset, accountId, activeWorkoutId, refreshKey, weekFrom, weekTo, enabled: !unconfirmed
  });
  const [openError, setOpenError] = useState('');
  const calendarError = readError || openError;
  useEffect(() => setOpenError(''), [offset]);
  // The week's totals sit in this card and follow the week shown. A failed read leaves them unknown
  // rather than reporting an empty week.
  const weekSummary = useMemo<CalendarWeekSummary>(() => ({
    from: weekFrom, to: weekTo,
    totals: initialLoading || readError ? null : calendarWeekTotals(calendar, weekFrom, weekTo)
  }), [calendar, initialLoading, readError, weekFrom, weekTo]);
  // Day cells each look up their own date; group once per loaded calendar.
  const entriesByDay = useMemo(() => {
    const byDay = new Map<string, WorkoutActivityItem[]>();
    for (const item of calendar) byDay.set(item.date, [...(byDay.get(item.date) ?? []), item]);
    return byDay;
  }, [calendar]);

  const openDay = useCallback(async (entries: WorkoutActivityItem[]) => {
    const performed = entries.find(entry => entry.status === 'completed')
      ?? entries.find(entry => entry.status === 'in_progress')
      ?? entries[0];
    if (!performed) return;
    setOpenError('');
    prefetchView('sessionDetail');
    try {
      onSession(await loadSessionDetail(performed.id));
    } catch {
      setOpenError('This workout could not be opened.');
    }
  }, [onSession]);

  const rangeLabel = calendarWeekRange(weekFrom, weekTo);
  const relativeLabel = calendarWeekRelative(offset);

  return (
    <section className="panel training-calendar-card" aria-label="Training calendar">
      <div className="calendar-card-header">
        <ProgramWeekCompletion program={program} />
        {offset !== 0 && (
          <Button
            variant="tertiary"
            className="calendar-today-btn"
            aria-label="Return to this week"
            onClick={() => setOffset(0)}
          >
            This week
          </Button>
        )}
      </div>

      <div className="calendar-month-nav">
        <Button
          aria-label="Previous week"
          variant="tertiary"
          className="calendar-nav-btn"
          onClick={() => setOffset(value => value - 1)}
        >
          <ChevronLeft size={18} />
        </Button>
        <Button
          variant="tertiary"
          className="calendar-month-label"
          aria-haspopup="dialog"
          aria-label={`${rangeLabel}, ${relativeLabel}. Open calendar`}
          onPointerEnter={() => void loadMonthSheet()}
          onFocus={() => void loadMonthSheet()}
          onClick={() => setSheetOpen(true)}
        >
          <span className="calendar-month-icon" aria-hidden="true"><CalendarDays size={18} /></span>
          <span className="calendar-month-text" aria-live="polite">
            <span className="calendar-range">{rangeLabel}</span>
            <span className="calendar-range-relative">{relativeLabel}</span>
          </span>
        </Button>
        <Button
          aria-label="Next week"
          variant="tertiary"
          className="calendar-nav-btn"
          onClick={() => setOffset(value => value + 1)}
        >
          <ChevronRight size={18} />
        </Button>
      </div>

      <div className="calendar-week-row" aria-busy={initialLoading} data-loading={initialLoading || undefined}>
        <TrainingCalendarWeek
          weekOffset={offset}
          today={today}
          entriesByDay={entriesByDay}
          label="Days of the week"
          onOpenDay={openDay}
        />
      </div>

      <ProgressStats week={weekSummary} />

      <div className="calendar-card-footer">
        <div className="calendar-legend-pills" aria-label="Calendar status legend">
          <span className="calendar-legend-pill"><Check size={12} strokeWidth={3} className="legend-mark completed" aria-hidden="true" />Completed</span>
          <span className="calendar-legend-pill"><i className="legend-dot in-progress" aria-hidden="true" />In progress</span>
          <span className="calendar-legend-pill"><i className="legend-dot rest" aria-hidden="true" />No workout</span>
        </div>
      </div>

      {calendarError && <InlineError className="calendar-error" live="status">{calendarError}</InlineError>}
      {sheetOpen && (
        <Suspense fallback={null}>
          <CalendarMonthSheet
            shownWeekFrom={weekFrom}
            today={today}
            accountId={accountId}
            activeWorkoutId={activeWorkoutId}
            refreshKey={refreshKey}
            enabled={!unconfirmed}
            onPickWeek={setOffset}
            onClose={() => setSheetOpen(false)}
          />
        </Suspense>
      )}
    </section>
  );
}
