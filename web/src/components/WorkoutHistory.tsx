import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Clock3, Dumbbell, History, Layers, Trash2, Trophy, WifiOff } from 'lucide-react';
import type { HistoryPage, HistorySummaryPage, Session, Unit } from '../types';
import { viewReadCache } from '../lib/viewReadCache';
import { ApiError, api } from '../lib/api';
import { forgetSessionDetail, prefetchSessionDetail, readCachedSessionDetail } from '../lib/sessionDetailLoad';
import { prefetchView, viewReady } from '../app/lazyViews';
import { duration, showSetCount, showVolume } from '../lib/training';
import { historyDay, historyMonths } from '../lib/historyGroups';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { Modal } from './ui/Modal';
import { useLoadMoreOnScroll } from './ui/useLoadMoreOnScroll';
import './History.css';
import './RenderWindow.css';
import { HistoryRowsSkeleton, RecentWorkoutsSkeleton } from './RecentWorkoutsSkeleton';
import {InlineError} from './ui/InlineError';

interface WorkoutHistoryProps {
  initial?: HistoryPage;
  accountId?: string;
  refreshKey?: object | string;
  unconfirmed?: boolean;
  unit: Unit;
  onSession: (s: Session) => void;
  onStart: () => void;
  onExercise?: (id: string) => void;
  onDeleted?: () => Promise<void>;
  /** Overview's short list: only the newest few, and a way to open the whole history. */
  recent?: { count: number; onShowAll: () => void };
  /** Drawn inside a sheet that already names the history, so no card or heading of its own. */
  embedded?: boolean;
}

export function WorkoutHistory({
  initial,
  accountId,
  refreshKey,
  unconfirmed = false,
  unit,
  onSession,
  onStart,
  onDeleted,
  recent,
  embedded = false
}: WorkoutHistoryProps) {
  const readKey = `${accountId ?? ''}:history`;
  const cached = viewReadCache.get<HistorySummaryPage>(readKey, refreshKey)
    ?? viewReadCache.getStale<HistorySummaryPage>(readKey);
  const [page, setPage] = useState<HistoryPage>(initial ?? { total: cached?.total ?? 0, page: 0, size: 20, sessions: cached?.sessions ?? [] });
  const [cursor, setCursor] = useState<{ at: string | null; id: string | null }>({ at: cached?.nextBeforeAt ?? null, id: cached?.nextBeforeId ?? null });
  const [loading, setLoading] = useState(!initial && !cached);
  const [error, setError] = useState('');
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [deleteSession, setDeleteSession] = useState<Session | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const epoch = useRef(0);

  useEffect(() => {
    const generation = ++epoch.current;
    controller.current?.abort();
    const active = new AbortController(); controller.current = active;
    busy.current = false;
    setError('');
    if (initial) {
      setPage(initial); setLoading(false);
      const last = initial.sessions.at(-1);
      setCursor({ at: last?.startedAt ?? null, id: last?.id ?? null });
    } else {
      const snapshot = viewReadCache.get<HistorySummaryPage>(readKey, refreshKey)
        ?? viewReadCache.getStale<HistorySummaryPage>(readKey);
      if (snapshot) {
        setPage({ total: snapshot.total ?? snapshot.sessions.length, page: 0, size: 20, sessions: snapshot.sessions });
        setCursor({ at: snapshot.nextBeforeAt, id: snapshot.nextBeforeId });
        setLoading(false);
      } else {
        setPage({ total: 0, page: 0, size: 20, sessions: [] });
        setCursor({ at: null, id: null });
        setLoading(!unconfirmed || navigator.onLine);
      }
      if (unconfirmed || viewReadCache.fresh(readKey, refreshKey)) return () => active.abort();
      api.historySummaries(null, null, active.signal).then(next => {
        if (active.signal.aborted || generation !== epoch.current) return;
        viewReadCache.set(readKey, refreshKey, next);
        setPage({ total: next.total ?? next.sessions.length, page: 0, size: 20, sessions: next.sessions });
        setCursor({ at: next.nextBeforeAt, id: next.nextBeforeId });
      }).catch(failure => {
        if (!active.signal.aborted && !snapshot) setError(failure instanceof ApiError ? failure.message : 'Could not load your history.');
      }).finally(() => { if (generation === epoch.current) setLoading(false); });
    }
    return () => { active.abort(); };
  }, [initial, accountId, refreshKey, unconfirmed, retryAttempt]);

  // Warm the newest few finished sessions while connected so tapping them from Overview or the
  // calendar opens their sets straight from the read cache even offline.
  useEffect(() => {
    if (!recent || unconfirmed || !accountId) return;
    const targets = page.sessions.slice(0, recent.count).filter(session =>
      !session.active && session.exercises.length === 0 && !readCachedSessionDetail(session.id, { accountId, revision: session.revision })
    );
    if (!targets.length) return;
    const timer = window.setTimeout(() => {
      for (const session of targets) prefetchSessionDetail(session.id, session.revision);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [recent?.count, unconfirmed, accountId, page.sessions]);

  const effectivePage = !initial && page.sessions.length === 0 && cached
    ? { total: cached.total ?? cached.sessions.length, page: 0, size: 20, sessions: cached.sessions }
    : page;
  const effectiveLoading = loading && effectivePage.sessions.length === 0;
  const effectiveCursor = !initial && page.sessions.length === 0 && cached
    ? { at: cached.nextBeforeAt ?? null, id: cached.nextBeforeId ?? null }
    : cursor;
  const hasMore = !recent && !unconfirmed && Boolean(effectiveCursor.at && effectiveCursor.id);
  const loadMoreRef = useLoadMoreOnScroll(!effectiveLoading && hasMore && !error, () => void more());

  async function more() {
    if (busy.current || !hasMore) return;
    busy.current = true; setLoading(true); setError('');
    const generation = epoch.current;
    try {
      const next = await api.historySummaries(cursor.at, cursor.id, controller.current?.signal);
      if (generation !== epoch.current) return;
      setPage(current => ({ ...current, total: next.total ?? current.total, page: current.page + 1,
        sessions: [...new Map([...current.sessions, ...next.sessions].map(session => [session.id, session])).values()] }));
      setCursor({ at: next.nextBeforeAt, id: next.nextBeforeId });
    } catch (failure) {
      if (!controller.current?.signal.aborted) setError(failure instanceof ApiError ? failure.message : 'Could not load more history.');
    } finally { if (generation === epoch.current) { busy.current = false; setLoading(false); } }
  }

  /// Pressing a row starts loading the summary's code and the session's exercises, so the tap that
  /// follows opens the summary straight away and the sets are usually already there.
  function prepareSession(session: Session) {
    prefetchView('sessionDetail');
    if (session.exercises.length === 0) prefetchSessionDetail(session.id, session.revision);
  }

  async function confirmDelete() {
    if (!deleteSession || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      await api.deleteWorkout(deleteSession.id);
      viewReadCache.reset();
      forgetSessionDetail(deleteSession.id);
      setPage(current => ({
        ...current,
        total: Math.max(0, current.total - 1),
        sessions: current.sessions.filter(s => s.id !== deleteSession.id)
      }));
      setDeleteSession(null);
      if (onDeleted) await onDeleted();
    } catch (failure) {
      setDeleteError(failure instanceof ApiError ? failure.message : 'Could not delete this workout.');
    } finally {
      setDeleting(false);
    }
  }

  const sessions = recent ? effectivePage.sessions.slice(0, recent.count) : effectivePage.sessions;
  // The short list reads newest first without month headings; the full history groups by month.
  const groups: { key: string; label: string | null; sessions: Session[] }[] = recent
    ? (sessions.length ? [{ key: 'recent', label: null, sessions }] : [])
    : historyMonths(sessions);
  // Overview's cards are drawn whole while the first read is out, in the cards' own shape.
  if (recent && effectiveLoading && !sessions.length && !error) return <RecentWorkoutsSkeleton count={recent.count} />;
  const surface = embedded ? 'history-embedded' : `panel${recent ? ' history-recent' : ''}`;

  return (
    <section className={`${surface}${sessions.length > 100 ? ' history-windowed' : ''}`}
      aria-label={recent ? 'Recent workouts' : 'Workout history'}>
      {recent ? (
        <div className="section-heading">
          <h2>Recent workouts</h2>
          {effectivePage.total > sessions.length && (
            <Button variant="tertiary" className="history-show-all" onClick={recent.onShowAll}>
              All history<ArrowRight size={15} aria-hidden="true" />
            </Button>
          )}
        </div>
      ) : (!embedded || effectivePage.total > sessions.length) && (
        <div className="section-heading">
          {!embedded && <h2>Workout history</h2>}
          {/* Only a partly loaded list needs a count; once everything is here it says nothing. */}
          {effectivePage.total > sessions.length && <span className="muted">Showing {sessions.length} of {effectivePage.total}</span>}
        </div>
      )}

      {error && <CardFeedback title="Could not load workout history" message={error}
        action={{ label: 'Retry', onClick: () => setRetryAttempt(value => value + 1), disabled: loading }} />}

      <div className="history-list">
        {groups.map(month => (
          <section className="history-month" key={month.key} aria-labelledby={month.label ? `history-month-${month.key}` : undefined}>
            {month.label && <h3 className="history-month-heading" id={`history-month-${month.key}`}>{month.label}</h3>}
            {month.sessions.map(session => {
              const prCount = session.prCount ?? 0;
              const hasVolume = session.volumeKg != null && session.volumeKg > 0;
              const day = historyDay(session.startedAt);
              const prPill = prCount > 0 && (
                <span className="pill pill-accent history-pr-pill">
                  <Trophy size={12} aria-hidden="true" />{prCount} {prCount === 1 ? 'PR' : 'PRs'}
                </span>
              );
              return (
                <div className="history-item-wrap" key={session.id}>
                  <Button
                    className="history-row"
                    variant="tertiary"
                    onPointerEnter={() => prefetchView('sessionDetail')}
                    onPointerDown={() => prepareSession(session)}
                    onFocus={() => prefetchView('sessionDetail')}
                    onClick={() => { prepareSession(session); void viewReady('sessionDetail').then(() => onSession(session)); }}
                  >
                    <span className="history-date" aria-hidden="true">
                      <span>{day.month}</span>
                      <strong>{day.day}</strong>
                    </span>
                    <span className="row-title">
                      {/* A recent card keeps the badge on its title line, so every card is the same two lines tall. */}
                      {recent
                        ? <span className="history-title-line"><strong>{session.name}</strong>{prPill}</span>
                        : <strong>{session.name}</strong>}
                      <span className="sr-only">{day.full}</span>
                      <span className="history-stats">
                        <span><Clock3 size={13} aria-hidden="true" />{duration(session)} min</span>
                        <span><Layers size={13} aria-hidden="true" />{showSetCount(session.completedSets)}</span>
                        {hasVolume && <span className="history-volume"><Dumbbell size={13} aria-hidden="true" />{showVolume(session.volumeKg, unit)}</span>}
                        {!recent && prPill}
                      </span>
                    </span>
                  </Button>
                  <MenuButton
                    label={`Actions for ${session.name}`}
                    variant="tertiary"
                    triggerClassName="history-menu-trigger"
                    portal
                  >
                    <MenuItem destructive onClick={() => { setDeleteError(''); setDeleteSession(session); }}>
                      <Trash2 size={14} /> Delete from history
                    </MenuItem>
                  </MenuButton>
                </div>
              );
            })}
          </section>
        ))}
      </div>

      {effectiveLoading && !sessions.length && <HistoryRowsSkeleton />}

      {!sessions.length && !effectiveLoading && !error && (
        unconfirmed && typeof navigator !== 'undefined' && !navigator.onLine ? (
          <div className="empty-message" data-tone="blue" role="status">
            <WifiOff size={26} aria-hidden="true" />
            <h3>Offline</h3>
            <p>Connect to load your workout history on this device.</p>
          </div>
        ) : (
          <div className="empty-message" data-tone="teal">
            <History size={26} aria-hidden="true" />
            <h3>No workouts yet</h3>
            <p>Finish a workout to see its sets and volume here.</p>
            <Button onClick={onStart}>Explore workouts<ArrowRight size={16} /></Button>
          </div>
        )
      )}

      {hasMore && (
        <Button ref={loadMoreRef} className="full-width" disabled={loading} onClick={more}>
          {loading ? 'Loading…' : 'Load more'}
        </Button>
      )}

      {deleteSession && (
        <Modal title="Delete workout?" onClose={() => { if (!deleting) setDeleteSession(null); }}>
          <div className="modal-body">
            <p>Are you sure you want to delete &ldquo;{deleteSession.name}&rdquo; from your history? This action cannot be undone.</p>
            {deleteError && <InlineError>{deleteError}</InlineError>}
            <div className="modal-actions">
              <Button variant="tertiary" disabled={deleting} onClick={() => setDeleteSession(null)}>Cancel</Button>
              <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
                {deleting ? 'Deleting…' : 'Delete'}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </section>
  );
}
