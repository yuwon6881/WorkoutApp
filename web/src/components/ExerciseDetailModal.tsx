import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { CalendarCheck, Clock3, Dumbbell, Layers, Repeat, Timer, Trash2, Trophy, Weight, type LucideIcon } from 'lucide-react';
import type { Exercise, ExerciseInsight, Unit } from '../types';
import { ApiError, api } from '../lib/api';
import { chartMetricLabel, chartMetricsFor, chartMetricTone, defaultChartMetric, formatMetricValue, metricValue, missingEstimateDetail, showEstimate, type ChartMetric, type MeasureTone } from '../lib/exerciseMetrics';
import { showSetDuration } from '../lib/setDuration';
import { useTrackRir } from '../lib/trackRir';
import { showSetCount, showVolume } from '../lib/training';
import { showExerciseWeight, type WithWeightBasis } from '../lib/weightBasis';
import { loadSummary } from '../lib/workoutLogging';
import { ExerciseHistoryEmpty, ExerciseProgressEmpty } from './ExerciseEmptyState';
import { ExerciseHero } from './ExerciseHero';
import { ExerciseHistory } from './ExerciseHistory';
import { ExerciseHistoryClearing } from './ExerciseHistoryClearing';
import { ExerciseProgressChart } from './ExerciseProgressChart';
import { ExerciseRepMaxes } from './ExerciseRepMaxes';
import { ExerciseSetup } from './ExerciseSetup';
import { useExerciseHistory } from './useExerciseHistory';
import { useExerciseInsight } from './useExerciseInsight';
import { useKnownLogged } from './useLastPerformed';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { InlineError } from './ui/InlineError';
import { Modal } from './ui/Modal';
import { SegmentedControl } from './ui/SegmentedControl';
import { Select } from './ui/Select';
import { ExerciseHistorySkeleton, ExerciseProgressSkeleton } from './ExerciseDetailSkeleton';
import './ExerciseDetail.css';

type DetailTab = 'progress' | 'history' | 'setup';

const rangeOptions = [
  { value: '1m', label: 'Last month' },
  { value: '3m', label: 'Last 3 months' },
  { value: '6m', label: 'Last 6 months' },
  { value: '1y', label: 'Last year' },
  { value: 'all', label: 'All time' }
];

function dateLabel(value: string | null | undefined) {
  if (!value) return '—';
  return new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
}

const workoutCount = (count: number | undefined) => count === undefined ? '' : `${count} ${count === 1 ? 'workout' : 'workouts'}`;

/// Progress opens on the chart and the best lifts; what the exercise needs at each gym waits in Setup.
/// Every tab stays mounted and the inactive ones are hidden, so changing tabs does not reload the
/// weight settings or collapse the history rows that were opened. Setup is mounted once the dialog shows.
export function ExerciseDetailModal({ exercise, unit, onClose, onChanged, onDeleted, notify }: {
  exercise: Exercise;
  unit: Unit;
  onClose: () => void;
  onChanged?: () => Promise<void> | void;
  /** Takes a deleted custom exercise off the lists behind this page before they are read again. */
  onDeleted?: (id: string) => void;
  notify?: (message: string) => void;
}) {
  const [detailTab, setDetailTab] = useState<DetailTab>('progress');
  const { insight, range, setRange, error, setError, retry, rangeLoading, historyCleared } = useExerciseInsight(exercise.id, onChanged);
  const [busy, setBusy] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const customDeletable = exercise.isCustom && !exercise.archived && !insight?.archived;
  const hasHistory = Boolean(insight && insight.totalHistoryRows > 0);
  const onProgress = detailTab === 'progress';
  const onHistory = detailTab === 'history';
  const setupReady = useDeferredValue(true, false) || detailTab === 'setup';
  const emptyHistory = insight && !hasHistory && !insight.historyClears?.length;
  const knownLogged = useKnownLogged(exercise.id);
  const [year, setYear] = useState<number | null>(null);
  const history = useExerciseHistory(exercise.id, onHistory && hasHistory, year);
  // Kept while a year is read, so the picker stays under the pointer.
  const years = useRef<number[]>([]);
  if (history.page?.years) years.current = history.page.years;
  const [historyOpened, setHistoryOpened] = useState(false);

  function openTab(tab: DetailTab) {
    setDetailTab(tab);
    if (tab === 'history') setHistoryOpened(true);
  }

  async function onHistoryCleared() {
    history.reset();
    setYear(null);
    years.current = [];
    await historyCleared();
  }

  async function deleteExercise() {
    setBusy(true);
    try {
      await api.deleteCustomExercise(exercise.id);
      onDeleted?.(exercise.id);
      onClose();
      void Promise.resolve(onChanged?.()).catch(() => undefined);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Could not delete this custom exercise.');
    } finally { setBusy(false); }
  }

  return <>
    <Modal title={exercise.name} onClose={onClose} wide className={`exercise-details${detailTab !== 'setup' && emptyHistory ? ' exercise-details-empty' : ''}`}>
      <ExerciseHero exercise={exercise} />
      <div className="modal-body exercise-detail-modal">
        <SegmentedControl label="Exercise detail view" value={detailTab} onChange={openTab}
          options={[{ value: 'progress', label: 'Progress' }, { value: 'history', label: 'History' }, { value: 'setup', label: 'Setup' }]} />

        <div className="exercise-detail-panel" hidden={detailTab !== 'setup'}>
          {setupReady && <ExerciseSetup key={exercise.id} exercise={exercise} unit={unit} active={detailTab === 'setup'} onChanged={onChanged} notify={notify} />}
        </div>

        {detailTab !== 'setup' && error && <CardFeedback title="Could not load this exercise" message={error}
          action={{ label: 'Retry', onClick: () => void retry() }} />}
        {detailTab !== 'setup' && !insight && !error && <ExerciseProgressSkeleton empty={knownLogged === false} />}
        {insight && !hasHistory && <div className="exercise-detail-panel" hidden={!onProgress}>
          <ExerciseProgressEmpty exerciseName={exercise.name} />
        </div>}

        {insight && hasHistory && <div className="exercise-detail-panel exercise-progress-panel" hidden={!onProgress} aria-busy={rangeLoading || undefined}>
          <ProgressPanel insight={insight} unit={unit} basis={{ weightBasis: insight.weightBasis ?? exercise.weightBasis }}
            range={range} onRange={setRange} />
        </div>}

        <div className="exercise-detail-panel" hidden={!onHistory}>
          {emptyHistory && <ExerciseHistoryEmpty />}
          {insight && hasHistory && <>
            <div className="section-heading exercise-history-heading">
              <h3>History <span className="exercise-history-count">{workoutCount(year === null ? insight.totalHistoryRows : history.page?.totalRows)}</span></h3>
              {years.current.length > 1 && <Select name="exercise-history-year" ariaLabel="History year" value={year ?? 0}
                onChange={value => setYear(value || null)}
                options={[{ value: 0, label: 'All years' }, ...years.current.map(value => ({ value, label: String(value) }))]} />}
            </div>
            {history.error ? <CardFeedback title="History unavailable" message={history.error}
              action={{ label: 'Retry', onClick: () => void history.retry() }} />
              : history.loading && !history.page ? <ExerciseHistorySkeleton />
                : <>
                  <ExerciseHistory rows={history.page?.rows ?? []}
                    exercise={{ ...exercise, weightBasis: insight.weightBasis ?? exercise.weightBasis }} unit={unit} />
                  {history.moreError && <InlineError>{history.moreError}</InlineError>}
                  {history.page && history.page.rows.length < history.page.totalRows && <div className="exercise-history-more">
                    <span className="muted">{history.page.rows.length} of {workoutCount(history.page.totalRows)} shown</span>
                    <Button variant="secondary" onClick={() => void history.loadMore()} disabled={history.loadingMore}>
                      {history.loadingMore ? 'Loading…' : 'Load more history'}
                    </Button>
                  </div>}
                </>}
          </>}
          {insight?.historyClears?.map(clear => <div className="exercise-history-cleared" role="status" key={clear.clearedAt}>
            Exercise history cleared on {dateLabel(clear.clearedAt)} · {showSetCount(clear.removedSets)} removed
          </div>)}
          {/* It checks what can be cleared as it mounts, which only the History tab needs. */}
          {historyOpened && Boolean(insight?.clearableSetCount) && <ExerciseHistoryClearing exerciseId={exercise.id}
            clearableSets={insight!.clearableSetCount} onCleared={onHistoryCleared} />}
        </div>
      </div>
      <div className={`modal-actions ${customDeletable ? '' : 'dismiss-only'}`.trim()}>
        {customDeletable && <Button variant="destructive" onClick={() => setDeleteConfirm(true)} disabled={busy}>
          <Trash2 size={15} />Delete custom exercise
        </Button>}
        <Button variant="primary" onClick={onClose}>Done</Button>
      </div>
    </Modal>
    {deleteConfirm && <Modal title="Delete custom exercise?" onClose={() => setDeleteConfirm(false)}>
      <div className="modal-body">
        <p>Past workouts and records are kept. Saved workouts that use it show it as deleted until you replace it.</p>
      </div>
      <div className="modal-actions">
        <Button variant="tertiary" onClick={() => setDeleteConfirm(false)}>Cancel</Button>
        <Button variant="destructive" onClick={() => void deleteExercise()} disabled={busy}>{busy ? 'Deleting…' : 'Delete exercise'}</Button>
      </div>
    </Modal>}
  </>;
}

export function ProgressPanel({ insight, unit, basis, range, onRange }: {
  insight: ExerciseInsight;
  unit: Unit;
  basis: WithWeightBasis;
  range: string;
  onRange: (range: string) => void;
}) {
  const [selectedMetric, setSelectedMetric] = useState<ChartMetric | null>(null);
  const trackRir = useTrackRir();
  const load = (kg: number | null | undefined) => showExerciseWeight(kg, unit, basis);
  const volume = (kg: number | null | undefined) => showVolume(kg ?? null, unit);
  const otherResistanceRecords = insight.addedLoadPrKg != null || insight.assistanceReductionPrKg != null || insight.systemLoadPrKg != null;
  const showExternalRecord = insight.externalLoadPrKg != null && !(insight.loadModel === 'external'
    && !otherResistanceRecords && insight.heaviestKg === insight.externalLoadPrKg);
  // Older rep records stay when an exercise becomes a timed one, and holds when it goes back.
  const hasRepRecords = insight.estimated1RmKg != null || insight.heaviestKg != null || insight.repPr != null
    || insight.largestSessionVolumeKg != null || otherResistanceRecords || insight.externalLoadPrKg != null;
  const hasHolds = insight.longestHoldSeconds != null;
  const metrics = chartMetricsFor(insight, hasRepRecords);
  const metric = selectedMetric && metrics.includes(selectedMetric) ? selectedMetric : defaultChartMetric(insight.points, metrics);
  const holdLoad = insight.longestHoldWeightKg == null ? null
    : loadSummary({ name: insight.name, loadModel: insight.loadModel, weightBasis: basis.weightBasis }, insight.longestHoldWeightKg, unit);
  const note = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');

  const chartPoints = useMemo(() => insight.points.map(point => ({
    key: `${point.sessionId}-${point.date}`, day: point.date, date: dateLabel(point.date), value: metricValue(point, metric),
    missingDetail: metric === 'estimated1rm' && point.estimated1RmKg == null ? missingEstimateDetail(point, unit, basis, trackRir) : undefined
  })), [insight.points, metric, unit, basis, trackRir]);

  if (insight.trackingMode === 'duration' && !hasRepRecords && !hasHolds) {
    return <>
      <h3>Timed progress</h3>
      <p>{insight.sessions} {insight.sessions === 1 ? 'workout' : 'workouts'} · {insight.setCount} working {insight.setCount === 1 ? 'set' : 'sets'}</p>
      <p className="muted">Open History to see each set’s duration and any weight you logged.</p>
    </>;
  }

  return <>
    <div className="section-heading">
      <h3>Progress</h3>
      <div className="detail-selectors">
        {metrics.length > 1 && <label className="field"><span>Metric</span>
          <Select name="progress-metric-select" label="Progress metric" value={metric}
            onChange={value => setSelectedMetric(value as ChartMetric)}
            options={metrics.map(value => ({ value, label: chartMetricLabel(value) }))} />
        </label>}
        {insight.totalHistoryRows > 1 && <label className="field"><span>Range</span>
          <Select name="progress-range-select" label="Progress range" value={range}
            onChange={value => onRange(value as string)} options={rangeOptions} />
        </label>}
      </div>
    </div>
    <ExerciseProgressChart label={`${chartMetricLabel(metric)} progress`} tone={chartMetricTone(metric)}
      missingLabel={metric === 'estimated1rm' ? 'No 1RM estimate' : undefined}
      missingMessage={metric === 'estimated1rm' ? 'No workouts in this range have a 1RM estimate.' : undefined}
      onViewVolume={() => setSelectedMetric('volume')}
      onShowAll={range === 'all' ? undefined : () => onRange('all')}
      format={value => formatMetricValue(value, metric, unit, basis)}
      formatTick={metric === 'hold' ? showSetDuration : undefined}
      points={chartPoints} />
    {insight.partialVolume && insight.points.some(point => point.volumeKg != null)
      && <p className="muted detail-note">* Volume is partial because one or more logged loads were unknown.</p>}
    <div className="detail-record-grid">
      {insight.longestHoldSeconds != null && <Record icon={Timer} label="Longest hold" value={showSetDuration(insight.longestHoldSeconds)}
        note={note(holdLoad === 'BW' ? null : holdLoad, dateLabel(insight.longestHoldDate))} />}
      {insight.heaviestHoldKg != null && <Record icon={Dumbbell} label="Heaviest hold" value={`${insight.loadModel === 'full_bodyweight' ? '+' : ''}${load(insight.heaviestHoldKg)}`}
        note={note(showSetDuration(insight.heaviestHoldSeconds), dateLabel(insight.heaviestHoldDate))} />}
      {/* A record with no logged load behind it (a rep-only movement) is left out, not shown as a dash. */}
      {insight.estimated1RmKg != null && <Record icon={Trophy} label="Estimated 1RM" value={showEstimate(insight.estimated1RmKg, unit, basis)}
        note={dateLabel(insight.estimated1RmDate)} />}
      {insight.heaviestKg != null && <Record icon={Dumbbell} label="Heaviest load" value={load(insight.heaviestKg)}
        note={`${insight.heaviestReps ? `${insight.heaviestReps} reps · ` : ''}${dateLabel(insight.heaviestDate)}`} />}
      {insight.largestSetVolumeKg != null && <Record icon={Layers} tone="teal" label="Set volume PR" value={volume(insight.largestSetVolumeKg)}
        note={dateLabel(insight.largestSetVolumeDate)} />}
      {insight.largestSessionVolumeKg != null && <Record icon={Weight} tone="teal" label="Session volume PR" value={volume(insight.largestSessionVolumeKg)}
        note={dateLabel(insight.largestSessionVolumeDate)} />}
      {(insight.repPr != null || !hasHolds) && <Record icon={Repeat} tone="blue" label="Most reps" value={insight.repPr ?? '—'} note={insight.repPr != null ? dateLabel(insight.repPrDate) : undefined} />}
      <Record icon={CalendarCheck} tone="green" label="Sessions" value={insight.sessions > 0 ? insight.sessions : '—'} note={insight.sessions > 0 ? 'completed workouts' : undefined} />
      <Record icon={Clock3} tone="green" label="Last performed" value={dateLabel(insight.lastPerformedDate)}
        note={insight.setCount > 0 ? `${insight.setCount} working sets` : undefined} />
    </div>
    {(showExternalRecord || otherResistanceRecords) && <div className="detail-resistance-records" aria-label="Resistance records">
      {showExternalRecord && <span>External load PR <strong>{load(insight.externalLoadPrKg)}</strong></span>}
      {insight.addedLoadPrKg != null && <span>Added load PR <strong>{load(insight.addedLoadPrKg)}</strong></span>}
      {insight.assistanceReductionPrKg != null && <span>Lowest assistance <strong>{load(insight.assistanceReductionPrKg)}</strong></span>}
      {insight.systemLoadPrKg != null && <span>System load PR <strong>{load(insight.systemLoadPrKg)}</strong></span>}
    </div>}
    {insight.repMaxes && <ExerciseRepMaxes estimated1RmKg={insight.estimated1RmKg}
      formatEstimate={kg => showEstimate(kg, unit, basis)} />}
  </>;
}

/// One record: its measure's icon in the colour the chart draws that measure in, then the figure.
function Record({ icon: Icon, tone = 'accent', label, value, note }: { icon: LucideIcon; tone?: MeasureTone; label: string; value: string | number; note?: string }) {
  return <div className="stat-card" data-tone={tone}>
    <i className="stat-icon" aria-hidden="true"><Icon size={16} /></i>
    <span className="stat-label">{label}</span>
    <strong>{value}</strong>
    {note && <small>{note}</small>}
  </div>;
}
