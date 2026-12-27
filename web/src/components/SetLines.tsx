import { MAX_SET_MARKS, splitTarget } from '../lib/dayOverview';
import { splitFigure } from '../lib/figures';
import type { SetSummaryLine } from '../lib/setSummary';
import './SetLines.css';

/// An exercise's sets as its plan prints them, one line for each run of the same target: a mark for
/// every set (hollow for a warm-up), how many, what to do and how hard, then the load Start pre-fills
/// in a column of its own.
export function SetLines({ lines }: { lines: readonly SetSummaryLine[] }) {
  if (lines.length === 0) return null;
  return <ul className="readonly-exercise-sets">
    {lines.map((line, index) => {
      // A warm-up the program gives no reps for is only that; a dash beside it says nothing more.
      const { reps, effort } = splitTarget(line.target);
      const bareWarmup = line.warmup && line.target === '—';
      return <li key={index} className={line.warmup ? 'is-warmup' : undefined}>
        <SetMarks count={line.count} />
        <span className="readonly-set-plan">
          <span className="readonly-set-count">{line.count} ×</span>{' '}
          {!bareWarmup && <span className="readonly-set-target">{reps}</span>}
          {effort && <span className="readonly-set-effort"><span className="sr-only"> · </span>{effort}</span>}
          {line.warmup && <span className="readonly-warmup-label">Warm-up</span>}
        </span>
        {line.load && <SetLoad load={line.load} />}
      </li>;
    })}
  </ul>;
}

function SetLoad({ load }: { load: string }) {
  const { figure, unit } = splitFigure(load);
  return <span className="readonly-set-load"><span className="sr-only">at </span>{figure}{unit && <> <small>{unit}</small></>}</span>;
}

function SetMarks({ count }: { count: number }) {
  const single = count > MAX_SET_MARKS;
  return <span className={`readonly-set-marks${single ? ' is-many' : ''}`} aria-hidden="true">
    {Array.from({ length: single ? 1 : count }, (_, mark) => <i key={mark} />)}
  </span>;
}
