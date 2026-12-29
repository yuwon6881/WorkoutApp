import { useMemo, useState, type CSSProperties } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { WorkoutActivityItem } from '../types';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { useYearActivity } from './useYearActivity';
import { calendarWeekTotals } from '../lib/calendarWeekSummary';
import {
  addMonths, clampMonth, compareMonths, monthBounds, monthOf, monthOfWeek, monthWeeks, weekOffsetBetween,
  type CalendarMonth
} from '../lib/calendarMonth';
import './CalendarMonthSheet.css';
import {InlineError} from './ui/InlineError';

const MONTH_LONG = new Intl.DateTimeFormat('en', { month: 'long' });
const MONTH_SHORT = new Intl.DateTimeFormat('en', { month: 'short' });
const DAY_LONG = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const monthName = (month: number) => MONTH_LONG.format(new Date(2000, month, 1, 12));
const shortMonth = (month: number) => MONTH_SHORT.format(new Date(2000, month, 1, 12));

type DayState = 'completed' | 'in_progress' | 'rest';

function dayState(entries: WorkoutActivityItem[] | undefined): DayState {
  if (entries?.some(entry => entry.status === 'in_progress')) return 'in_progress';
  return entries?.some(entry => entry.status === 'completed') ? 'completed' : 'rest';
}

const STATE_TEXT: Record<DayState, string> = {
  completed: 'workout completed',
  in_progress: 'workout in progress',
  rest: 'no workout'
};

interface CalendarMonthSheetProps {
  /** Monday of the week the Overview shows, which the sheet opens on and marks. */
  shownWeekFrom: string;
  today: string;
  accountId: string;
  activeWorkoutId: string | null;
  refreshKey: unknown;
  enabled?: boolean;
  onPickWeek: (offset: number) => void;
  onClose: () => void;
}

/// A month at a time; its title opens the months of the year, where the arrows step whole years.
/// Picking a day shows its week on the Overview, so going back months never means swiping through
/// every week between.
export function CalendarMonthSheet({ shownWeekFrom, today, accountId, activeWorkoutId, refreshKey, enabled = true, onPickWeek, onClose }: CalendarMonthSheetProps) {
  const [shown, setShown] = useState<CalendarMonth>(() => monthOfWeek(shownWeekFrom, today));
  const [choosingMonth, setChoosingMonth] = useState(false);
  const { items, first, error } = useYearActivity({ year: shown.year, accountId, activeWorkoutId, refreshKey, enabled });
  const month = clampMonth(shown, first, today);
  const earliest = first ? monthOf(first) : monthOf(today);
  const latest = monthOf(today);

  const byDay = useMemo(() => {
    const map = new Map<string, WorkoutActivityItem[]>();
    for (const item of items ?? []) map.set(item.date, [...(map.get(item.date) ?? []), item]);
    return map;
  }, [items]);
  const workoutsPerMonth = useMemo(() => {
    const counts = Array.from({ length: 12 }, () => 0);
    for (const item of items ?? []) if (item.status === 'completed') counts[Number(item.date.slice(5, 7)) - 1]++;
    return counts;
  }, [items]);
  const bounds = monthBounds(month);
  const totals = items ? calendarWeekTotals(items, bounds.from, bounds.to) : null;
  const weeks = monthWeeks(month);
  // The month opens out of the week the Overview was showing: the further a week lies from it, the later it lands.
  const shownRow = weeks.findIndex(week => week[0] === shownWeekFrom);
  const unfold = (row: number) => shownRow < 0 ? undefined
    : { '--away': Math.abs(row - shownRow), '--side': Math.sign(row - shownRow) } as CSSProperties;

  const busiestMonth = Math.max(1, ...workoutsPerMonth);
  const pickYear = (year: number) => setShown(clampMonth({ year, month: month.month }, first, today));
  // In the month picker the arrows step a year; in the month view, a month.
  const step = (direction: 1 | -1) => {
    if (choosingMonth) pickYear(month.year + direction);
    else setShown(addMonths(month, direction));
  };
  const canGoBack = choosingMonth ? month.year > earliest.year : compareMonths(month, earliest) > 0;
  const canGoForward = choosingMonth ? month.year < latest.year : compareMonths(month, latest) < 0;
  const awayFromToday = compareMonths(month, latest) !== 0;
  const goToToday = () => { setShown(latest); setChoosingMonth(false); };
  const pickDay = (day: string) => {
    onPickWeek(weekOffsetBetween(day, today));
    onClose();
  };

  return (
    <Modal title="Training calendar" onClose={onClose} className="calendar-month-sheet" animateExit>
      <div className="calendar-sheet-body">
        <div className="calendar-sheet-toolbar">
          <Button
            variant="tertiary"
            className="calendar-sheet-month-label"
            aria-expanded={choosingMonth}
            aria-label={choosingMonth ? `${month.year}. Back to ${monthName(month.month)}` : `${monthName(month.month)} ${month.year}. Choose another month`}
            onClick={() => setChoosingMonth(value => !value)}
          >
            {!choosingMonth && (
              <span className="calendar-sheet-month-name">
                <span className="calendar-sheet-month-long">{monthName(month.month)}</span>
                <span className="calendar-sheet-month-short">{shortMonth(month.month)}</span>
              </span>
            )}
            <span className="calendar-sheet-month-year">{month.year}</span>
            <ChevronDown size={16} aria-hidden="true" className="calendar-sheet-month-caret" />
          </Button>
          <div className="calendar-sheet-steps">
            {awayFromToday && (
              <Button variant="tertiary" className="calendar-sheet-today" aria-label="Go to this month" onClick={goToToday}>
                Today
              </Button>
            )}
            <Button
              variant="tertiary"
              className="calendar-sheet-arrow"
              aria-label={choosingMonth ? 'Previous year' : 'Previous month'}
              disabled={!canGoBack}
              onClick={() => step(-1)}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </Button>
            <Button
              variant="tertiary"
              className="calendar-sheet-arrow"
              aria-label={choosingMonth ? 'Next year' : 'Next month'}
              disabled={!canGoForward}
              onClick={() => step(1)}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </Button>
          </div>
        </div>

        {choosingMonth ? (
          <div className="calendar-month-grid" role="group" aria-label={`Months of ${month.year}`}>
            {workoutsPerMonth.map((count, index) => {
              const candidate = { year: month.year, month: index };
              const outside = compareMonths(candidate, earliest) < 0 || compareMonths(candidate, latest) > 0;
              return (
                <Button
                  key={index}
                  variant="tertiary"
                  className="calendar-month-tile"
                  aria-pressed={index === month.month}
                  disabled={outside}
                  aria-label={`${monthName(index)} ${month.year}${items && !outside ? `, ${count} ${count === 1 ? 'workout' : 'workouts'}` : ''}`}
                  onClick={() => { setShown(candidate); setChoosingMonth(false); }}
                >
                  <span className="calendar-month-tile-name">{shortMonth(index)}</span>
                  <span className="calendar-month-tile-count">{!items || outside ? ' ' : count ? `${count} ${count === 1 ? 'workout' : 'workouts'}` : 'None'}</span>
                  <span className="calendar-month-tile-meter" aria-hidden="true">
                    <i style={{ width: items && !outside ? `${(count / busiestMonth) * 100}%` : 0 }} />
                  </span>
                </Button>
              );
            })}
          </div>
        ) : (
          <div className="calendar-sheet-grid" role="grid" aria-label={`${monthName(month.month)} ${month.year}`} aria-busy={!items}>
            <div className="calendar-sheet-weekdays" role="row">
              {WEEKDAYS.map(day => <span key={day} role="columnheader">{day}</span>)}
            </div>
            {weeks.map((week, row) => (
              <div key={week[0]} role="row" style={unfold(row)} className={`calendar-sheet-week${week[0] === shownWeekFrom ? ' is-shown' : ''}`}>
                {week.map(day => {
                  const state = dayState(byDay.get(day));
                  const outside = day < bounds.from || day > bounds.to;
                  const isToday = day === today;
                  return (
                    <span role="gridcell" key={day}>
                      <Button
                        presentation="plain"
                        className={`calendar-sheet-day state-${state}${outside ? ' is-outside' : ''}${isToday ? ' is-today' : ''}${day > today ? ' is-ahead' : ''}`}
                        aria-label={`${DAY_LONG.format(new Date(`${day}T12:00:00`))}, ${items ? STATE_TEXT[state] : 'loading'}${isToday ? ', today' : ''}. Show this week`}
                        aria-current={isToday ? 'date' : undefined}
                        onClick={() => pickDay(day)}
                      >
                        <span className="calendar-sheet-day-number">{Number(day.slice(8))}</span>
                        <span className="calendar-sheet-day-mark" aria-hidden="true" />
                      </Button>
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        )}

        <dl className="calendar-sheet-totals" aria-label={`${monthName(month.month)} totals`}>
          <div><dt>Workouts</dt><dd>{totals ? totals.sessions : '–'}</dd></div>
          <div><dt>Sets</dt><dd>{totals?.workingSets ?? '–'}</dd></div>
          <div><dt>Time</dt><dd>{totals?.trainingMinutes != null ? <>{totals.trainingMinutes}<small> min</small></> : '–'}</dd></div>
        </dl>
        {error && <InlineError className="calendar-sheet-error" live="status">{error}</InlineError>}
      </div>
    </Modal>
  );
}
