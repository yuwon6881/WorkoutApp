import { useMemo, useState } from 'react';
import type { Session } from '../types';
import { reaimLoadBand, sessionHasLoadBand, withLoadBandTargets, type LoadBand } from '../lib/loadBand';

/// The session's choice of where to aim in printed %1RM bands. Like the rest choice it lives in
/// component state, so every workout starts in the middle and nobody is asked; choosing an end
/// re-aims the unlogged sets still holding a band weight and leaves typed and logged values alone.
export function useLoadBand(draft: Session, change: (next: Session) => unknown) {
  const [band, setBand] = useState<LoadBand>('middle');
  const shown = useMemo(() => withLoadBandTargets(draft, band), [draft, band]);
  const choose = (next: LoadBand) => {
    setBand(next);
    const reaimed = reaimLoadBand(draft, next);
    if (reaimed !== draft) void change(reaimed);
  };
  return {
    band,
    /** The draft with each banded set's target at the chosen end, for display. */
    shown,
    /** Props for the top bar's band selector, which only appears when the plan prints a band. */
    topBarProps: { loadBand: band, onLoadBandChange: choose, showLoadBand: sessionHasLoadBand(draft.exercises) }
  };
}
