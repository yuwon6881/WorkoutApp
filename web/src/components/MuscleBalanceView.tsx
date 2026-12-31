import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import type { MuscleBalanceRow, MuscleBalanceView as MuscleBalanceData } from '../types';
import { ApiError, api } from '../lib/api';
import { viewReadCache } from '../lib/viewReadCache';
import { useServerOffline } from '../lib/viewReadScope';
import { replacingShown } from '../lib/serverWait';
import { formatSets, orderBreakdownGroups, peakSets, RANGES } from '../lib/muscleBalance';
import { MUSCLE_BREAKDOWN_NOTE } from '../lib/muscleBreakdownNote';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { OfflineMessage } from './ui/OfflineMessage';
import { Select } from './ui/Select';
import { UpdatingLine } from './ui/UpdatingLine';
import { MotionPanel } from './ui/Motion';
import { BodyMap, MuscleDetail } from './BodyMap';
import { MuscleBreakdownGroup } from './MuscleBreakdownGroup';
import { BodyMapPlatesSkeleton } from './BodyMapPlatesSkeleton';
import { MuscleCoverageSkeleton } from './MuscleCoverageSkeleton';
import './MuscleBalance.css';

type BalanceRange = typeof RANGES[number]['value'];
const LONGEST_RANGE: BalanceRange = '3m';

function dateLabel(value: string | null) {
  if (!value) return '—';
  const date = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
}

const LOWER_BODY_MUSCLES = new Set([
  'Quads', 'Hamstrings', 'Glutes', 'Abductors', 'Calves', 'Adductors'
]);

function isLowerBody(muscle: string): boolean {
  return LOWER_BODY_MUSCLES.has(muscle);
}

function sortMuscles(rows: MuscleBalanceRow[]) {
  return [...rows].sort((a, b) => b.sets - a.sets || a.muscle.localeCompare(b.muscle));
}

export function MuscleBalanceView({ accountId = '', timeZone, onExercise, refreshKey, unconfirmed = false }: { accountId?: string; timeZone: string; onExercise: (id: string) => void; refreshKey?: string; unconfirmed?: boolean }) {
  const offline = useServerOffline();
  const [range, setRange] = useState<BalanceRange>('1w');
  const [retry, setRetry] = useState(0);
  const scope = `${accountId}:${timeZone}:${refreshKey ?? ''}`;
  const cacheKey = accountId ? `${accountId}:muscle-balance:${range}:${timeZone}` : '';
  const cachedView = cacheKey
    ? (viewReadCache.get<MuscleBalanceData>(cacheKey, refreshKey ?? '') ?? viewReadCache.getStale<MuscleBalanceData>(cacheKey))
    : undefined;
  const [views, setViews] = useState<{ scope: string; ranges: Partial<Record<BalanceRange, MuscleBalanceData>> }>({ scope, ranges: {} });
  const [loading, setLoading] = useState(!cachedView);
  const [error, setError] = useState('');
  const [pinnedMuscle, setPinnedMuscle] = useState<string | null>(null);
  const [openMuscle, setOpenMuscle] = useState<string | null>(null);
  const [hoveredMuscle, setHoveredMuscle] = useState<string | null>(null);
  const requestId = useRef(0);
  const activeMuscle = hoveredMuscle ?? pinnedMuscle;
  const view = (views.scope === scope ? views.ranges[range] : undefined) ?? cachedView;
  const muscles = useMemo(() => sortMuscles(view?.muscles ?? []), [view?.muscles]);
  const trained = useMemo(() => muscles.filter(muscle => muscle.sets > 0), [muscles]);
  const peak = useMemo(() => peakSets(muscles), [muscles]);
  const detail = useMemo(() => muscles.find(muscle => muscle.muscle === activeMuscle) ?? null, [activeMuscle, muscles]);

  const upperMuscles = useMemo(() => muscles.filter(m => !isLowerBody(m.muscle)), [muscles]);
  const lowerMuscles = useMemo(() => muscles.filter(m => isLowerBody(m.muscle)), [muscles]);
  const maxMuscleSets = useMemo(() => Math.max(...muscles.map(m => m.sets), 0), [muscles]);
  // The half of the body that was trained more leads, so what was done is seen before what was not.
  const breakdownGroups = useMemo(() => orderBreakdownGroups([
    { title: 'Upper body', muscles: upperMuscles },
    { title: 'Lower body', muscles: lowerMuscles }
  ]), [upperMuscles, lowerMuscles]);

  useEffect(() => {
    const cached = cacheKey
      ? (viewReadCache.get<MuscleBalanceData>(cacheKey, refreshKey ?? '') ?? viewReadCache.getStale<MuscleBalanceData>(cacheKey))
      : undefined;
    if (unconfirmed) {
      setLoading(!cached && !offline);
      setError('');
      return;
    }
    if (cacheKey && retry === 0 && viewReadCache.fresh(cacheKey, refreshKey ?? '')) {
      setLoading(false);
      setError('');
      return;
    }
    const controller = new AbortController();
    const id = ++requestId.current;
    setLoading(!cached);
    setError('');

    const read = api.muscleBalance(range, timeZone, controller.signal);
    (cached ? replacingShown(read) : read)
      .then(next => {
        if (controller.signal.aborted || id !== requestId.current) return;
        if (cacheKey) viewReadCache.set(cacheKey, refreshKey ?? '', next);
        setViews(current => ({ scope, ranges: { ...(current.scope === scope ? current.ranges : {}), [range]: next } }));
      })
      .catch(failure => {
        if (controller.signal.aborted || id !== requestId.current) return;
        if (!cached) setError(failure instanceof ApiError ? failure.message : 'Muscle coverage could not be loaded.');
      })
      .finally(() => {
        if (!controller.signal.aborted && id === requestId.current) setLoading(false);
      });

    return () => controller.abort();
  }, [range, retry, timeZone, refreshKey, unconfirmed, offline, cacheKey, scope]);

  /// Tapping a muscle on the figure pins it, which is how a touch device reads the same stats a
  /// pointer gets by hovering. It marks the muscle's row but never opens it: a tap in one card does
  /// not unfold another.
  const selectMuscle = useCallback((muscleName: string) => {
    setPinnedMuscle(current => (current === muscleName ? null : muscleName));
    setHoveredMuscle(current => (current === muscleName && pinnedMuscle === muscleName ? null : current));
  }, [pinnedMuscle]);

  /// A breakdown row opens its own contributing lifts, and shows the muscle on the figure while it is open.
  const toggleRow = useCallback((muscleName: string) => {
    const next = openMuscle === muscleName ? null : muscleName;
    setOpenMuscle(next);
    setPinnedMuscle(next);
  }, [openMuscle]);

  return (
    <div className="muscle-balance-page">
      <div className="page-heading">
        <h1 data-page-heading tabIndex={-1}>Muscle coverage</h1>
        <div className="heading-actions">
          <div className="muscle-balance-range-control">
            {/* Announced, never drawn: a visible label here pushed the period picker aside while the first read was in flight. */}
            {loading && <span className="sr-only" role="status">Updating muscle coverage</span>}
            <Select
              name="muscle-balance-range"
              ariaLabel="Muscle coverage period"
              value={range}
              options={RANGES.map(option => ({ value: option.value, label: option.label }))}
              onChange={value => setRange(value as BalanceRange)}
            />
          </div>
        </div>
      </div>

      {error && (
        <CardFeedback className="muscle-balance-error" message={error}
          actions={<Button variant="secondary" onClick={() => setRetry(value => value + 1)}>
            <RotateCw size={15} />Retry
          </Button>} />
      )}

      {!view && loading && (
        <section className="muscle-balance-loading" aria-label="Loading muscle coverage" aria-busy="true"><MuscleCoverageSkeleton plates={BodyMapPlatesSkeleton} /></section>
      )}

      {!view && !loading && !error && (
        <section className="panel">
          <OfflineMessage>Muscle coverage loads here when you’re back online.</OfflineMessage>
        </section>
      )}

      {view && (
        <>
          <div className="muscle-balance-stats-strip arrives" role="region" aria-label="Coverage summary">
            <div className="muscle-balance-stat-card">
              <span className="muscle-balance-stat-label">Workouts</span>
              <strong className="muscle-balance-stat-value">{view.sessions ? view.sessions : '—'}</strong>
            </div>
            <div className="muscle-balance-stat-card">
              <span className="muscle-balance-stat-label">Total sets</span>
              <strong className="muscle-balance-stat-value">{view.totalSets > 0 ? formatSets(view.totalSets) : '—'}</strong>
            </div>
            <div className="muscle-balance-stat-card">
              <span className="muscle-balance-stat-label">Trained groups</span>
              <strong className="muscle-balance-stat-value">{trained.length > 0 ? `${trained.length} of ${muscles.length}` : '—'}</strong>
            </div>
            <div className="muscle-balance-stat-card">
              <span className="muscle-balance-stat-label">Top muscle</span>
              <strong className="muscle-balance-stat-value">{trained[0]?.muscle ?? '—'}</strong>
            </div>
          </div>

          <div className="muscle-balance-main-grid">
            <section className="panel muscle-balance-map-panel" aria-busy={loading}>
              <UpdatingLine />
              <div className="section-heading muscle-balance-section-heading">
                <h2>Anatomy map</h2>
                {/* The key sits above the figure so it is read first, even when the map fills the screen. */}
                <div className="muscle-balance-legend" role="img" aria-label="Sets scale, from untrained to most sets">
                  <span>None</span>
                  <i className="legend-swatch empty" /><i className="legend-swatch low" /><i className="legend-swatch mid" /><i className="legend-swatch peak" />
                  <span>Most</span>
                </div>
              </div>
              <MotionPanel motionKey={`muscle-map-${range}`} className="muscle-balance-map-body">
                <BodyMap
                  muscles={view.muscles}
                  peak={peak}
                  activeMuscle={activeMuscle}
                  onHoverMuscle={setHoveredMuscle}
                  onSelectMuscle={selectMuscle}
                />
                <MuscleDetail muscle={detail} dateLabel={dateLabel} />
              </MotionPanel>
              {view.unattributedSets > 0 && (
                <p className="muscle-balance-unattributed">
                  {formatSets(view.unattributedSets)} completed {view.unattributedSets === 1 ? 'set could' : 'sets could'} not be matched to a muscle and are excluded from the map.
                  {view.unattributedExamples.length > 0 && <> Examples: {view.unattributedExamples.slice(0, 3).join(', ')}.</>}
                </p>
              )}
            </section>

            <section className="panel muscle-breakdown-panel" aria-labelledby="muscle-breakdown-heading">
              <UpdatingLine />
              <div className="section-heading muscle-breakdown-heading">
                <div>
                  <h2 id="muscle-breakdown-heading">Muscle breakdown</h2>
                  <p className="muscle-breakdown-subtitle">{MUSCLE_BREAKDOWN_NOTE}</p>
                </div>
              </div>

              {/* An empty window says so once, instead of a column of zero rows, and offers a longer one. */}
              {/* A muscle the lifter has open stays in place at zero, so clearing its history never removes what they were reading. */}
              {view.totalSets === 0 && !openMuscle ? (
                <div className="muscle-breakdown-empty" role="status">
                  <p>No working sets logged in the {(RANGES.find(option => option.value === range)?.label ?? 'chosen period').toLowerCase()}. Each logged set counts toward the muscles it trains here.</p>
                  {range !== LONGEST_RANGE && <Button variant="secondary" onClick={() => setRange(LONGEST_RANGE)}>Show the last 3 months</Button>}
                </div>
              ) : (
                <div className="muscle-breakdown-groups">
                  {breakdownGroups.map(group => <MuscleBreakdownGroup key={group.title} title={group.title} muscles={group.muscles} peak={maxMuscleSets}
                    activeMuscle={pinnedMuscle} openMuscle={openMuscle} onToggle={toggleRow} onHover={setHoveredMuscle} onExercise={onExercise} />)}
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
