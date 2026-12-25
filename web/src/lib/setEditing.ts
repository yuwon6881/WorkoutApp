import type { DraftSet } from '../types';
import { applySetType, getSetType, type SetType } from './setTypes';
import { blankSet } from './programDraftWeeks';
import { targetReserve } from './liveAdjustment';

type Effort = Pick<DraftSet, 'targetRpe' | 'rir'>;

const NO_EFFORT: Effort = { targetRpe: null, rir: null };
const effortOf = ({ targetRpe, rir }: DraftSet): Effort => ({ targetRpe, rir });

/// The effort a set gets when it has none of its own to go back to: what the closest straight
/// working set asks for, the one before it first. A plan that leaves effort unstated stays unstated.
export function nearbyEffort(sets: DraftSet[], index: number): Effort {
  const nearest = sets
    .map((set, position) => ({ set, distance: Math.abs(position - index), after: position > index ? 1 : 0 }))
    .filter(({ set, distance }) => distance > 0 && !set.warmup && getSetType(set) !== 'amrap')
    .sort((left, right) => left.distance - right.distance || left.after - right.after)[0];
  return nearest ? effortOf(nearest.set) : effortOf(blankSet());
}

/// Where a set stands once it has become `type`. Warm-ups always come first, so a set turned into
/// one joins the end of them, and one turned into a working set starts the working sets.
export function setPlaceAs(sets: DraftSet[], index: number, type: SetType): number {
  const chosen = sets[index];
  if (!chosen || !!chosen.warmup === (type === 'warmup')) return index;
  const others = sets.filter((_, position) => position !== index);
  const firstWorking = others.findIndex(set => !set.warmup);
  return firstWorking < 0 ? others.length : firstWorking;
}

/// Changes one set's type and no other's, moving it where that type belongs (`setPlaceAs`). A warm-up
/// and a set to failure hold no effort of the plan's own, so leaving either takes the effort of the
/// sets beside it. Timed sets have none.
export function withSetType(sets: DraftSet[], index: number, type: SetType, timed = false): DraftSet[] {
  const chosen = sets[index];
  if (!chosen || getSetType(chosen) === type) return sets;
  let changed: DraftSet = { ...chosen, ...applySetType(chosen, type) };
  if (type !== 'warmup') {
    const stamped = getSetType(chosen) === 'amrap' && targetReserve(chosen) === 0;
    if (timed) changed = { ...changed, ...NO_EFFORT };
    else if (type !== 'amrap' && (chosen.warmup || stamped)) changed = { ...changed, ...nearbyEffort(sets, index) };
  }
  const next = sets.filter((_, position) => position !== index);
  next.splice(setPlaceAs(sets, index, type), 0, changed);
  return next;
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
