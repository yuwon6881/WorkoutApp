import { useEffect, useState } from 'react';
import type { Unit } from '../types';
import { BAR_WEIGHTS, DEFAULT_PLATES, PLATE_SETS } from '../lib/plateMath';

/// The plates a lifter's gym has and the bar they last chose, kept on this device per unit: they
/// describe the gym floor, not training data, so they never leave the browser.
export type PlateSetup = { plates: number[]; bar: number | null };

const KEY = 'workout.plate-setup.v1';

type Stored = Partial<Record<Unit, { plates?: unknown; bar?: unknown }>>;

function readStored(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) as Stored : {};
  } catch {
    // Unreadable storage (private mode, a corrupt value) falls back to the standard set.
    return {};
  }
}

function readSetup(unit: Unit): PlateSetup {
  const saved = readStored()[unit];
  const known = PLATE_SETS[unit];
  const plates = Array.isArray(saved?.plates)
    ? saved.plates.filter((plate): plate is number => typeof plate === 'number' && known.includes(plate))
    : [...DEFAULT_PLATES[unit]];
  const bar = typeof saved?.bar === 'number' && BAR_WEIGHTS[unit].includes(saved.bar) ? saved.bar : null;
  return { plates: plates.length ? plates : [...DEFAULT_PLATES[unit]], bar };
}

export function usePlateSetup(unit: Unit) {
  const [setup, setSetup] = useState<PlateSetup>(() => readSetup(unit));
  useEffect(() => { setSetup(readSetup(unit)); }, [unit]);
  const update = (next: PlateSetup) => {
    setSetup(next);
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...readStored(), [unit]: next }));
    } catch {
      // Storage is best-effort: the choice still applies for this visit.
    }
  };
  return { setup, update };
}
