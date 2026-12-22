import type { DraftSet } from '../types';
import { applySetType, getSetType, type SetType } from './importSetTypes';
import { blankSet } from './importDraftWeeks';
import { targetReserve } from './liveAdjustment';

type Effort = Pick<DraftSet, 'targetRpe' | 'rir'>;

const NO_EFFORT: Effort = { targetRpe: null, rir: null };
const effortOf = ({ targetRpe, rir }: DraftSet): Effort => ({ targetRpe, rir });

/// The effort a set gets when it has none of its own to go back to: what the closest straight
/// working set asks for, the one before it first. A plan that leaves effort unstated stays unstated.
function nearbyEffort(sets: DraftSet[], index: number): Effort {
  const nearest = sets
    .map((set, position) => ({ set, distance: Math.abs(position - index), after: position > index ? 1 : 0 }))
    .filter(({ set, distance }) => distance > 0 && !set.warmup && getSetType(set) !== 'amrap')
    .sort((left, right) => left.distance - right.distance || left.after - right.after)[0];
  return nearest ? effortOf(nearest.set) : effortOf(blankSet());
}

/// Changes one set's type. Warm-ups always come first, so the sets before a new warm-up warm up too
/// and the ones after a new working set work. A warm-up and a set to failure hold no effort of the
/// plan's own, so leaving either takes the effort of the sets beside it. Timed sets have none.
export function withSetType(sets: DraftSet[], index: number, type: SetType, timed = false): DraftSet[] {
  const chosen = sets[index];
  if (!chosen || getSetType(chosen) === type) return sets;
  const working = (set: DraftSet, position: number, next: SetType): DraftSet => {
    const changed = { ...set, ...applySetType(set, next) };
    if (timed) return { ...changed, ...NO_EFFORT };
    const stamped = getSetType(set) === 'amrap' && targetReserve(set) === 0;
    return next !== 'amrap' && (set.warmup || stamped) ? { ...changed, ...nearbyEffort(sets, position) } : changed;
  };
  return sets.map((set, position) => {
    if (type === 'warmup') return position <= index && !set.warmup ? { ...set, ...applySetType(set, 'warmup') } : set;
    if (position === index) return working(set, position, type);
    return position > index && set.warmup ? working(set, position, 'normal') : set;
  });
}

/// One more set like the last. After a warm-up it is the first working set, so the warm-up's own
/// load and note stay behind.
export function withSetAdded(sets: DraftSet[], timed = false): DraftSet[] {
  const last = sets.at(-1);
  const previous = last ?? blankSet();
  const effort = timed ? NO_EFFORT : previous.warmup ? nearbyEffort(sets, sets.length) : effortOf(previous);
  return [...sets, {
    ...previous, ...(previous.warmup ? { loadText: null, notes: null } : {}), ...effort, warmup: false,
    repsSource: 'userEdited', rpeSource: 'userEdited', restSource: 'userEdited'
  }];
}
