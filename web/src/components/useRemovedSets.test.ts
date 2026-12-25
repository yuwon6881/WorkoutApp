import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoggedSet, Session, SessionExercise } from '../types';
import { blankPrescription, withSetRemoved } from '../lib/workoutDraft';

type StateSlot = { value: unknown };
const states: StateSlot[] = [];
const refs: { current: unknown }[] = [];
const effects: Array<{ deps?: unknown[]; cleanup?: void | (() => void) }> = [];
let stateCursor = 0;
let refCursor = 0;
let effectCursor = 0;

vi.mock('react', () => ({
  useState: <T>(initial: T | (() => T)) => {
    const slot = states[stateCursor++] ??= { value: typeof initial === 'function' ? (initial as () => T)() : initial };
    const set = (next: T | ((prev: T) => T)) => {
      slot.value = typeof next === 'function' ? (next as (prev: T) => T)(slot.value as T) : next;
    };
    return [slot.value as T, set] as const;
  },
  useRef: <T>(initial: T) => {
    const slot = refs[refCursor++] ??= { current: initial };
    return slot as { current: T };
  },
  useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
    const slot = effects[effectCursor++] ??= {};
    if (slot.deps && deps && deps.every((value, index) => Object.is(value, slot.deps![index]))) return;
    if (typeof slot.cleanup === 'function') slot.cleanup();
    slot.deps = deps;
    slot.cleanup = effect();
  }
}));

vi.mock('./ui/Motion', () => ({ useReducedMotion: () => true }));

const { useRemovedSets } = await import('./useRemovedSets');

function makeSet(id: string, position: number, patch: Partial<LoggedSet> = {}): LoggedSet {
  return { id, position, weightKg: 60, reps: 8, rpe: 8, rir: '2', done: false, warmup: false, resistanceMode: 'external', ...patch };
}

function makeDraft(sets: LoggedSet[], warmups: boolean[] = sets.map(set => set.warmup)): Session {
  const exercise: SessionExercise = {
    id: 'ex1', exerciseId: 'bench', name: 'Bench', position: 0, note: '', sequenceGroup: '',
    substitutions: [], progression: null, sets,
    prescription: warmups.map(warmup => ({ ...blankPrescription(), warmup }))
  };
  return {
    id: 's1', templateId: 't1', programId: null, name: 'Push', note: '', active: true,
    startedAt: '2026-12-25T08:00:00Z', finishedAt: null, revision: 1, volumeKg: null,
    completedSets: 0, warmupSets: 0, exercises: [exercise]
  };
}

function createHarness(initial: Session) {
  let current = initial;
  const render = () => {
    stateCursor = 0;
    refCursor = 0;
    effectCursor = 0;
    return useRemovedSets(current, 0, next => { current = next; });
  };
  return {
    render,
    setDraft: (next: Session) => { current = next; },
    draft: () => current
  };
}

beforeEach(() => {
  states.length = 0;
  refs.length = 0;
  effects.length = 0;
  vi.stubGlobal('window', { setTimeout: () => 1, clearTimeout: () => undefined });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useRemovedSets undo ordering', () => {
  it('hides and blocks undo of an unlogged warm-up once a later set is logged', () => {
    const start = makeDraft([makeSet('w1', 0, { warmup: true }), makeSet('s1', 1)]);
    const removal = withSetRemoved(start, 0, 0)!;
    const harness = createHarness(removal.next);

    let api = harness.render();
    api.hold(start.exercises[0], removal.removed, 'W1', 56);
    api = harness.render();
    expect(api.after(null)).toHaveLength(1);

    const logged = makeDraft([{ ...removal.next.exercises[0].sets[0], done: true }], [false]);
    harness.setDraft(logged);
    api = harness.render();
    expect(api.after(null)).toHaveLength(0);
    expect(api.orphaned(logged.exercises[0])).toHaveLength(0);

    api.undo('w1');
    expect(harness.draft().exercises[0].sets.map(s => s.id)).toEqual(['s1']);
  });

  it('restores an unlogged working set right after the last logged set when one was logged since removal', () => {
    const start = makeDraft([makeSet('s1', 0), makeSet('s2', 1), makeSet('s3', 2)]);
    const removal = withSetRemoved(start, 0, 0)!;
    const harness = createHarness(removal.next);

    let api = harness.render();
    api.hold(start.exercises[0], removal.removed, '1', 56);
    const logged = makeDraft([
      { ...removal.next.exercises[0].sets[0], done: true },
      removal.next.exercises[0].sets[1]
    ]);
    harness.setDraft(logged);
    api = harness.render();
    expect(api.after(null)).toHaveLength(1);

    api.undo('s1');
    expect(harness.draft().exercises[0].sets.map(s => s.id)).toEqual(['s2', 's1', 's3']);
    expect(harness.draft().exercises[0].sets.map(s => s.position)).toEqual([0, 1, 2]);
  });

  it('returns a logged set to its original place on undo', () => {
    const start = makeDraft([makeSet('s1', 0, { done: true }), makeSet('s2', 1, { done: true })]);
    const removal = withSetRemoved(start, 0, 0)!;
    const harness = createHarness(removal.next);

    let api = harness.render();
    api.hold(start.exercises[0], removal.removed, '1', 56);
    api = harness.render();
    api.undo('s1');
    expect(harness.draft().exercises[0].sets.map(s => s.id)).toEqual(['s1', 's2']);
    expect(harness.draft().exercises[0].sets.map(s => s.position)).toEqual([0, 1]);
  });
});
