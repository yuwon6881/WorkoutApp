import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { exerciseNameRuns, hiddenExercises, type ExerciseNameRun } from '../lib/exerciseNameRuns';
import { fittingCount } from '../lib/fittingCount';
import { CountTag } from './ui/CountTag';
import './DayExercisePreview.css';

/// Shown before the row has been measured, and wherever layout cannot be measured at all.
const UNMEASURED_COUNT = 4;

function PreviewItem({ run }: { run: ExerciseNameRun }) {
  return <span className="pdl-preview-item">
    <span className="pdl-preview-name" title={run.name}>{run.name}</span>
    {run.count > 1 && <span className="pdl-preview-repeat" title={`${run.count} entries on this day`}>×{run.count}</span>}
  </span>;
}

/// A narrow phone shows only the number, so the first name keeps the room; the word is still read out.
function MoreTag({ count }: { count: number }) {
  return <CountTag className="pdl-preview-more">+{count}<span className="pdl-preview-more-word"> more</span></CountTag>;
}

/// A day's exercise names on exactly one line, a dot between each: as many as fit at the row's
/// current width, then "+N more". The names are measured once in a hidden copy, so a resize only recounts.
export function DayExercisePreview({ names }: { names: readonly string[] }) {
  const row = useRef<HTMLSpanElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const runs = useMemo(() => exerciseNameRuns(names), [names]);
  const [fitting, setFitting] = useState(UNMEASURED_COUNT);
  const shown = Math.min(runs.length, fitting);

  useLayoutEffect(() => {
    const element = row.current;
    const ruler = measure.current;
    if (!element || !ruler) return;
    const widths = [...ruler.querySelectorAll<HTMLElement>('.pdl-preview-item')].map(item => item.getBoundingClientRect().width);
    const moreWidth = ruler.querySelector<HTMLElement>('.pdl-preview-more')?.getBoundingClientRect().width ?? 0;
    const gap = Number.parseFloat(getComputedStyle(element).columnGap) || 0;
    const recount = () => {
      const available = element.getBoundingClientRect().width;
      // Nothing to measure against (a hidden tab or a test DOM): keep the unmeasured count.
      if (available <= 0 || widths.every(width => width === 0)) return;
      setFitting(fittingCount(widths, available, gap, moreWidth));
    };
    recount();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(recount);
    observer.observe(element);
    return () => observer.disconnect();
  }, [runs]);

  const hidden = hiddenExercises(runs, shown);
  return (
    <span className="pdl-exercise-preview">
      <span className="pdl-preview-row" ref={row}>
        {runs.slice(0, shown).map(run => <PreviewItem key={run.name} run={run} />)}
        {hidden > 0 && <MoreTag count={hidden} />}
      </span>
      <span className="pdl-preview-ruler" ref={measure} aria-hidden="true">
        {runs.map(run => <PreviewItem key={run.name} run={run} />)}
        <MoreTag count={names.length} />
      </span>
    </span>
  );
}
