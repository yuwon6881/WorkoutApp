import { useEffect, useRef } from 'react';
import type { Session } from '../types';
import { movedLoadGrids } from '../lib/exerciseLoadGrid';

/// Weights changed anywhere but the workout's own dialog (an exercise's Setup, the gym's equipment
/// weights, another device) reach the draft with the next read. The exercises whose weights moved are
/// handed over once, so their untouched sets can be aimed at weights that exist now.
export function useLoadGridChanges(draft: Session, enabled: boolean, onMoved: (exerciseIds: ReadonlySet<string>) => void) {
  const seen = useRef(draft);
  useEffect(() => {
    const moved = movedLoadGrids(seen.current, draft);
    seen.current = draft;
    if (enabled && moved.size) onMoved(moved);
  }, [draft]);
}
