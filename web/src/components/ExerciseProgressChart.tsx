import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { chartScale, datePositions, dateTicks, downsampleChartPoints, nearestPointIndex, tickLabel, type ChartPoint } from '../lib/progressChart';
import type { MeasureTone } from '../lib/exerciseMetrics';
import { Button } from './ui/Button';

export type { ChartPoint };

const padLeft = 40;
const padRight = 18;
const padTop = 14;
const padBottom = 30;
/// Used until the canvas is measured; its real size comes from ExerciseDetail.css.
const fallbackSize = { width: 600, height: 176 };
/// Dots closer than this run together, so a busier chart shows its line and the picked workout only.
const DOT_SPACING = 13;
const LABEL_SPACING = 62;

/// A line progress chart for exercise tracking. It draws at the canvas's real pixel size so dots stay
/// round, places workouts by date, and every workout is selectable by pressing or sliding along the
/// plot (the nearest one to the pointer) or by arrow keys. Only measured values anchor the line.
export function ExerciseProgressChart({ points, label, tone = 'accent', format, formatTick = tickLabel, missingLabel = 'No value for this workout',
  missingMessage = 'No values are available for this metric in this range.', onViewVolume, onShowAll }: {
  points: ChartPoint[];
  label: string;
  /** The colour of the measure shown. */
  tone?: MeasureTone;
  format: (value: number | null) => string;
  /** How the scale beside the line reads, where a plain number would not say it. */
  formatTick?: (value: number) => string;
  missingLabel?: string;
  missingMessage?: string;
  onViewVolume?: () => void;
  /** Offered where the range holds no workout; absent when it already covers everything. */
  onShowAll?: () => void;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  /** Where a touch came down that is not yet known to be for the chart. */
  const touched = useRef<number | null>(null);
  const [{ width, height }, setSize] = useState(fallbackSize);
  const [selected, setSelected] = useState<string | null>(null);

  const known = useMemo(() => points.filter(point => point.value !== null), [points]);
  // A long history holds more workouts than the plot has pixels: the line is thinned to what can be
  // seen, while navigation, scale and picking keep every one.
  const drawn = useMemo(() => new Set(downsampleChartPoints(known, Math.max(80, Math.round(width / 2)))), [known, width]);
  const showDots = known.length * DOT_SPACING <= width - padLeft - padRight;
  const hasTrend = known.length > 1;

  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth, clientHeight } = element;
      if (clientWidth > 0 && clientHeight > 0) setSize(size => size.width === clientWidth && size.height === clientHeight ? size : { width: clientWidth, height: clientHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasTrend]);

  const scale = useMemo(() => chartScale(hasTrend ? known.map(point => point.value!) : [0]), [hasTrend, known]);
  const baselineY = height - padBottom;
  const plotHeight = baselineY - padTop;
  const days = useMemo(() => points.map(point => point.day), [points]);
  const xs = useMemo(() => datePositions(days, padLeft, width - padRight), [days, width]);
  const dates = useMemo(() => dateTicks(days, padLeft, width - padRight, Math.floor((width - padLeft - padRight) / LABEL_SPACING)), [days, width]);
  const y = (value: number) => baselineY - ((value - scale.min) / (scale.max - scale.min)) * plotHeight;

  const line = points.flatMap((point, i) =>
    point.value === null || !drawn.has(point) ? [] : [`${xs[i].toFixed(1)} ${y(point.value).toFixed(1)}`]);
  const left = line[0]?.split(' ')[0], right = line.at(-1)?.split(' ')[0];

  if (!points.length) {
    return <div className="exercise-chart exercise-chart-empty">
      <span className="muted">No completed working sets in this range.</span>
      {onShowAll && <Button variant="secondary" onClick={onShowAll}>Show all time</Button>}
    </div>;
  }
  const latestKnown = known.at(-1);
  const selectedIndex = selected === null ? -1 : points.findIndex(point => point.key === selected);
  const index = selectedIndex >= 0 ? selectedIndex : latestKnown ? points.lastIndexOf(latestKnown) : points.length - 1;
  const current = points[index];
  const currentValue = current.value === null ? missingLabel : format(current.value);

  // A finger that comes down to scroll the page past the chart picks nothing: a touch has to be a tap or
  // move across first. The browser takes the scroll itself (touch-action), which ends the pointer.
  function press(event: PointerEvent<HTMLDivElement>) {
    touched.current = event.pointerType === 'mouse' ? null : event.clientX;
    if (touched.current === null) { event.currentTarget.setPointerCapture(event.pointerId); pick(event); }
  }

  function follow(event: PointerEvent<HTMLDivElement>) {
    if (event.buttons !== 1) return;
    if (touched.current !== null) {
      if (Math.abs(event.clientX - touched.current) < 6) return;
      touched.current = null;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    pick(event);
  }

  function pick(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    setSelected(points[nearestPointIndex(xs, ((event.clientX - box.left) / box.width) * width)].key);
  }

  function step(event: KeyboardEvent<HTMLDivElement>) {
    const next = event.key === 'ArrowLeft' ? index - 1 : event.key === 'ArrowRight' ? index + 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? points.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    selectAt(next);
  }

  function selectAt(next: number) {
    if (next >= 0 && next < points.length) setSelected(points[next].key);
  }

  const lastIndex = points.length - 1;
  const activeX = xs[index];
  const activeY = current.value === null ? null : y(current.value);

  return (
    <div className="exercise-chart" data-tone={tone}>
      <div className="exercise-chart-header">
        <div className="exercise-chart-readout" aria-live="polite" aria-atomic="true">
          <span>{current.date}</span>
          <span className="exercise-chart-position">Workout {index + 1} of {points.length}</span>
        </div>
        {points.length > 1 && <div className="exercise-chart-nav" role="group" aria-label="Browse workouts">
          <Button aria-label="Previous workout" title="Previous workout" aria-disabled={index === 0} onClick={() => selectAt(index - 1)}>
            <ChevronLeft size={18} aria-hidden="true" />
          </Button>
          <Button aria-label="Next workout" title="Next workout" aria-disabled={index === lastIndex} onClick={() => selectAt(index + 1)}>
            <ChevronRight size={18} aria-hidden="true" />
          </Button>
        </div>}
      </div>
      <div className="exercise-chart-value" ref={readout} tabIndex={-1} aria-live="polite" aria-atomic="true">
        <strong className={current.value === null ? 'missing' : undefined}>{currentValue}</strong>
        <span>{current.value === null ? 'Workout recorded' : label.replace(/ progress$/, '')}</span>
      </div>
      {hasTrend && <div
        ref={canvas}
        className="exercise-chart-canvas"
        role="slider"
        tabIndex={0}
        aria-label={`${label}, session ${index + 1} of ${points.length}`}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={index + 1}
        aria-valuetext={`${current.date}: ${currentValue}`}
        onPointerDown={press}
        onPointerMove={follow}
        onPointerUp={event => { if (touched.current !== null) { touched.current = null; pick(event); } }}
        onPointerCancel={() => { touched.current = null; }}
        onKeyDown={step}
      >
        <svg className="exercise-chart-svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          {scale.ticks.map(tick => (
            <g key={tick}>
              <line className="exercise-chart-grid" x1={padLeft} x2={width - padRight} y1={y(tick)} y2={y(tick)} />
              <text className="exercise-chart-tick" x={padLeft - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle">{formatTick(tick)}</text>
            </g>
          ))}

          {points.length > 1 && <line className="exercise-chart-guide" x1={activeX} x2={activeX} y1={padTop} y2={baselineY} />}

          <path className="exercise-chart-area" d={`M ${left} ${baselineY} L ${line.join(' L ')} L ${right} ${baselineY} Z`} />
          <path className="exercise-chart-line" d={'M ' + line.join(' L ')} />

          {showDots && points.map((point, i) => point.value !== null &&
            i !== index && <circle key={point.key} className="exercise-chart-dot" cx={xs[i]} cy={y(point.value)} r={4} />)}

          {activeY !== null && <>
            <circle className="exercise-chart-halo" cx={activeX} cy={activeY} r={10} />
            <circle className="exercise-chart-dot active" cx={activeX} cy={activeY} r={5.5} />
          </>}

          {dates.map(tick => <text key={tick.x} className="exercise-chart-tick" x={tick.x} y={height - 8}
            textAnchor={tick.x < padLeft + 20 ? 'start' : tick.x > width - padRight - 20 ? 'end' : 'middle'}>{tick.label}</text>)}
        </svg>
      </div>}
      {!known.length && <p className="exercise-chart-note muted">{missingMessage}</p>}
      {!hasTrend && latestKnown && current.value === null && <p className="exercise-chart-note muted">
        Only value in this range: {format(latestKnown.value)} · {latestKnown.date}
      </p>}
      {current.missingDetail && <div className="exercise-chart-detail">
        <div aria-live="polite">
          {current.missingDetail.set && <p className="exercise-chart-note"><strong>{current.missingDetail.set}</strong></p>}
          <p className="exercise-chart-note muted">{current.missingDetail.reason}</p>
        </div>
        {current.missingDetail.hasVolume && onViewVolume && <Button variant="tertiary" onClick={() => {
          onViewVolume();
          readout.current?.focus({ preventScroll: true });
        }}>View volume</Button>}
      </div>}
    </div>
  );
}
