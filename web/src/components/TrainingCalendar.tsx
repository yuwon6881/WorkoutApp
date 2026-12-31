import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { HistoryPage, ProgramSummary, Session, WorkoutActivityItem } from '../types';
import { localDate, weekDays } from '../lib/training';
import { loadSessionDetail, prefetchSessionDetail } from '../lib/sessionDetailLoad';
import { prefetchView } from '../app/lazyViews';
import { ProgramWeekCompletion } from './ProgramWeekCompletion';
import { Button } from './ui/Button';
import './TrainingCalendar.css';
import { TrainingCalendarWeek } from './TrainingCalendarWeek';
import { useCalendarActivity } from './useCalendarActivity';
import { calendarWeekLabel, calendarWeekRange, calendarWeekRelative, calendarWeekTotals, type CalendarWeekSummary } from '../lib/calendarWeekSummary';
import { ProgressStats } from './ProgressPanels';
import {InlineError} from './ui/InlineError';
import { UpdatingLine } from './ui/UpdatingLine';
import { useServerOffline } from '../lib/viewReadScope';

const loadMonthSheet = () => import('./CalendarMonthSheet');
const CalendarMonthSheet = lazy(() => loadMonthSheet().then(module => ({ default: module.CalendarMonthSheet })));

/** What a tap on a day opens: the finished workout before one still going. */
const workoutOf = (entries: WorkoutActivityItem[]) => entries.find(entry => entry.status === 'completed')
  ?? entries.find(entry => entry.status === 'in_progress')
  ?? entries[0];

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
  // Which way the weeks last turned, so the days arrive from that side.
  const [turned, setTurned] = useState<'back' | 'on' | null>(null);
  const showWeek = useCallback((next: number) => {
    if (next === offset) return;
    setTurned(next < offset ? 'back' : 'on');
    setOffset(next);
  }, [offset]);
  const days = weekDays(offset);
  const [sheetOpen, setSheetOpen] = useState(false);
  const weekFrom = localDate(days[0]);
  const weekTo = localDate(days[6]);
  const today = localDate(new Date());
  const { items: calendar, loading: initialLoading, error: readError } = useCalendarActivity({
    offset, accountId, activeWorkoutId, refreshKey, weekFrom, weekTo, enabled: !unconfirmed
  });
  // Offline, a week that is not on this device is unknown rather than on its way.
  const serverOffline = useServerOffline();
  const reading = initialLoading && !serverOffline;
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

  const pressDay = useCallback((entries: WorkoutActivityItem[]) => {
    const performed = workoutOf(entries);
    if (performed?.status !== 'completed') return;
    prefetchView('sessionDetail');
    prefetchSessionDetail(performed.id);
  }, []);

  const openDay = useCallback(async (entries: WorkoutActivityItem[]) => {
    const performed = workoutOf(entries);
    if (!performed) return;
    setOpenError('');
    prefetchView('sessionDetail');
    try {
      onSession(await loadSessionDetail(performed.id));
    } catch {
      setOpenError('This workout could not be opened.');
    }
  }, [onSession]);

  const rangeLabel = calendarWeekRange(weekFrom, weekTo, today);
  const relativeLabel = calendarWeekRelative(offset);

  return (
    <section className="panel training-calendar-card" aria-label="Training calendar">
      <UpdatingLine />
      <div className="calendar-card-header">
        <ProgramWeekCompletion program={program} />
      </div>

      <div className="calendar-month-nav">
        <Button
          variant="tertiary"
          className="calendar-month-label"
          aria-haspopup="dialog"
          aria-expanded={sheetOpen}
          aria-label={`${relativeLabel}, ${calendarWeekLabel(weekFrom, weekTo)}. Open calendar`}
          onPointerEnter={() => void loadMonthSheet()}
          onFocus={() => void loadMonthSheet()}
          onClick={() => setSheetOpen(true)}
        >
          <span className="calendar-month-text" aria-live="polite">
            <span className="calendar-range-relative">
              {relativeLabel}<ChevronDown size={16} className="calendar-month-caret" aria-hidden="true" />
            </span>
            <span className="calendar-range">{rangeLabel}</span>
          </span>
        </Button>
        <div className="calendar-nav-steps">
          {offset !== 0 && (
            <Button
              variant="tertiary"
              className="calendar-today-btn"
              aria-label="Return to this week"
              onClick={() => showWeek(0)}
            >
              Today
            </Button>
          )}
          <Button
            aria-label="Previous week"
            variant="tertiary"
            className="calendar-nav-btn"
            onClick={() => showWeek(offset - 1)}
          >
            <ChevronLeft size={18} />
          </Button>
          <Button
            aria-label="Next week"
            variant="tertiary"
            className="calendar-nav-btn"
            onClick={() => showWeek(offset + 1)}
          >
            <ChevronRight size={18} />
          </Button>
        </div>
      </div>

      <div className="calendar-week-row" key={offset} data-turned={turned ?? undefined} aria-busy={reading} data-loading={reading || undefined}>
        <TrainingCalendarWeek
          weekOffset={offset}
          today={today}
          entriesByDay={entriesByDay}
          label="Days of the week"
          onOpenDay={openDay}
          onPressDay={pressDay}
        />
      </div>

      <ProgressStats week={weekSummary} />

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
            onPickWeek={showWeek}
            onClose={() => setSheetOpen(false)}
          />
        </Suspense>
      )}
    </section>
  );
}
