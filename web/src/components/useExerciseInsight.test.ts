import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExerciseInsight } from '../types';
import { api } from '../lib/api';
import { viewReadCache } from '../lib/viewReadCache';

let currentScope: string | null = '["acc-1",{"history":1}]';
let effectEntries: { effect: () => void | (() => void); deps?: unknown[] }[] = [];
const cleanups = new Map<number, void | (() => void)>();
const prevDeps = new Map<number, unknown[] | undefined>();
const stateSlots: { value: unknown; setter: (next: unknown) => void }[] = [];
const refSlots: { current: unknown }[] = [];
const memoSlots: { value: unknown; deps?: unknown[] }[] = [];
let stateCursor = 0;
let refCursor = 0;
let memoCursor = 0;

function sameDeps(a?: unknown[], b?: unknown[]) {
  return Boolean(a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i])));
}

vi.mock('react', () => ({
  createContext: <T>(initial: T) => ({ _initial: initial }),
  useContext: () => currentScope,
  useRef: <T>(initial: T) => {
    const index = refCursor++;
    if (!refSlots[index]) refSlots[index] = { current: initial };
    return refSlots[index] as { current: T };
  },
  useCallback: <T>(callback: T, deps?: unknown[]) => {
    const index = memoCursor++;
    const slot = memoSlots[index];
    if (slot && sameDeps(slot.deps, deps)) return slot.value as T;
    memoSlots[index] = { value: callback, deps };
    return callback;
  },
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
    effectEntries.push({ effect, deps });
  },
  useState: <T>(initial: T) => {
    const index = stateCursor++;
    if (!stateSlots[index]) {
      const slot: { value: unknown; setter: (next: unknown) => void } = {
        value: typeof initial === 'function' ? (initial as () => unknown)() : initial,
        setter: (next: unknown) => {
          slot.value = typeof next === 'function' ? (next as (prev: unknown) => unknown)(slot.value) : next;
        }
      };
      stateSlots[index] = slot;
    }
    return [stateSlots[index].value as T, stateSlots[index].setter as (next: T) => void];
  }
}));

import { useExerciseInsight } from './useExerciseInsight';

function renderHook(exerciseId = 'bench', onChanged?: () => Promise<void> | void) {
  stateCursor = 0;
  refCursor = 0;
  memoCursor = 0;
  effectEntries = [];
  const result = useExerciseInsight(exerciseId, onChanged);
  effectEntries.forEach((entry, index) => {
    if (!prevDeps.has(index) || !sameDeps(prevDeps.get(index), entry.deps)) {
      const previous = cleanups.get(index);
      if (typeof previous === 'function') previous();
      cleanups.set(index, entry.effect());
      prevDeps.set(index, entry.deps);
    }
  });
  return result;
}

function pagePayload(page: number, totalHistoryRows: number, prefix: string): ExerciseInsight {
  return {
    id: 'bench',
    name: 'Bench',
    muscle: 'Chest',
    equipment: 'Barbell',
    loadModel: 'external',
    loadStepKg: 2.5,
    isCustom: false,
    archived: false,
    sessions: 4,
    setCount: 12,
    clearableSetCount: 12,
    totalHistoryRows,
    page,
    size: 1,
    estimated1RmKg: 120,
    estimated1RmDate: '2026-10-27',
    heaviestKg: 100,
    heaviestReps: 8,
    heaviestDate: '2026-10-27',
    largestSetVolumeKg: 800,
    largestSetVolumeDate: '2026-10-27',
    largestSessionVolumeKg: 2400,
    largestSessionVolumeDate: '2026-10-27',
    repPr: 10,
    repPrDate: '2026-10-27',
    lastPerformedDate: '2026-10-27',
    partialVolume: false,
    points: [],
    history: [{
      sessionId: `${prefix}-${page}`,
      sessionName: `${prefix} ${page}`,
      programName: null,
      date: '2026-10-27',
      setCount: 3,
      volumeKg: 2400,
      partial: false,
      finishedAt: '2026-10-27T12:00:00Z'
    }]
  };
}

afterEach(() => {
  for (const cleanup of cleanups.values()) if (typeof cleanup === 'function') cleanup();
  cleanups.clear();
  prevDeps.clear();
  stateSlots.length = 0;
  refSlots.length = 0;
  memoSlots.length = 0;
  effectEntries = [];
  stateCursor = 0;
  refCursor = 0;
  memoCursor = 0;
  currentScope = '["acc-1",{"history":1}]';
  viewReadCache.reset();
  vi.restoreAllMocks();
});

const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe('useExerciseInsight', () => {
  it('reuses a range already read and keeps the last figures while another is read', async () => {
    const spy = vi.spyOn(api, 'exerciseInsight').mockImplementation(async (_id, range) => pagePayload(0, 2, range!));
    let hook = renderHook('bench');
    await settle();
    hook = renderHook('bench');
    expect(hook.insight?.history[0].sessionId).toBe('3m-0');

    hook.setRange('1m');
    hook = renderHook('bench');
    expect(hook.insight?.history[0].sessionId).toBe('3m-0');
    expect(hook.rangeLoading).toBe(true);
    await settle();
    hook = renderHook('bench');
    expect(hook.insight?.history[0].sessionId).toBe('1m-0');
    expect(hook.rangeLoading).toBe(false);

    hook.setRange('3m');
    hook = renderHook('bench');
    await settle();
    expect(renderHook('bench').insight?.history[0].sessionId).toBe('3m-0');
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('forgets every range once the history is cleared', async () => {
    const spy = vi.spyOn(api, 'exerciseInsight').mockResolvedValue(pagePayload(0, 2, 'before'));
    renderHook('bench');
    await settle();
    const hook = renderHook('bench');
    spy.mockResolvedValue(pagePayload(0, 0, 'cleared'));
    await hook.historyCleared();
    expect(renderHook('bench').insight?.history[0].sessionId).toBe('cleared-0');
  });
});
