import { showActualRir } from '../../lib/training';
import { getRirColorClass } from './RpeControl';

function reserve(rir: string | null | undefined, rpe: number | null): number | null {
  const text = rir?.trim();
  if (text) {
    if (text === '5+') return 5;
    const parsed = Number(text);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return rpe !== null ? Math.max(0, 10 - rpe) : null;
}

/// A logged set's effort as text in its tier's colour (tones.css). A set with none recorded shows
/// nothing rather than a dash.
export function EffortText({ rir, rpe, className }: { rir: string | null | undefined; rpe: number | null; className: string }) {
  const effort = showActualRir(rir, rpe);
  if (effort === '—') return null;
  return <span className={`${className} effort-text ${getRirColorClass(reserve(rir, rpe))}`.trim()}>{effort}</span>;
}
