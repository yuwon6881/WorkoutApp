import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanReview } from '../lib/planReview';

// Minimal React hook harness: state is kept by call order and effects run after each render.
const states: unknown[] = [];
const refs: { current: unknown }[] = [];
const effects: { deps: unknown[]; cleanup: void | (() => void) }[] = [];
let queued: { run: () => void | (() => void); deps: unknown[] }[] = [];
let stateCursor = 0;
let refCursor = 0;
vi.mock('react', () => ({
  useState: <T>(initial: T) => {
    const index = stateCursor++;
    if (!(index in states)) states[index] = initial;
    return [states[index] as T, (next: T | ((previous: T) => T)) => {
      states[index] = typeof next === 'function' ? (next as (previous: T) => T)(states[index] as T) : next;
    }] as const;
  },
  useRef: <T>(initial: T) => refs[refCursor++] ??= { current: initial },
  useCallback: <T>(callback: T) => callback,
  useEffect: (run: () => void | (() => void), deps: unknown[]) => { queued.push({ run, deps }); }
}));

let quiet = true;
vi.mock('./ui/useQuietScreen', () => ({ useQuietScreen: () => quiet }));
const nextPlanQuestion = vi.hoisted(() => vi.fn());
vi.mock('../lib/planReview', () => ({ nextPlanQuestion }));

const { usePlanQuestion } = await import('./usePlanQuestion');

function render(waiting: string[], online = true) {
  stateCursor = 0; refCursor = 0; queued = [];
  const result = usePlanQuestion('me', waiting, online);
  queued.forEach(({ run, deps }, index) => {
    const before = effects[index];
    if (before && before.deps.length === deps.length && before.deps.every((value, at) => Object.is(value, deps[at]))) return;
    if (before?.cleanup) before.cleanup();
    effects[index] = { deps, cleanup: run() };
  });
  return result;
}
const settle = () => new Promise(resolve => setTimeout(resolve));
const review = (id: string, programRevision = 1) => ({ workout: { id }, preview: { programRevision } }) as unknown as PlanReview;

beforeEach(() => {
  states.length = 0; refs.length = 0; effects.length = 0; quiet = true;
  nextPlanQuestion.mockReset().mockResolvedValue(null);
});

describe('the question about a workout finished on the watch', () => {
  it('is read only once nothing else is open, so it knows of an edit made meanwhile', async () => {
    const waiting = ['a'];
    quiet = false;
    render(waiting);
    expect(nextPlanQuestion).not.toHaveBeenCalled();

    nextPlanQuestion.mockResolvedValue(review('a', 2));
    quiet = true;
    render(waiting);
    await settle();
    expect(render(waiting).review?.preview.programRevision).toBe(2);
  });

  it('is dropped when something opened while it was being read, and read again afterwards', async () => {
    const waiting = ['a'];
    nextPlanQuestion.mockResolvedValue(review('a'));
    render(waiting);
    quiet = false;
    render(waiting);
    await settle();
    expect(render(waiting).review).toBeNull();

    nextPlanQuestion.mockResolvedValue(review('a', 2));
    quiet = true;
    render(waiting);
    await settle();
    expect(render(waiting).review?.preview.programRevision).toBe(2);
  });

  it('closes once another device answered it, even when the next one cannot be read', async () => {
    nextPlanQuestion.mockResolvedValue(review('a'));
    const waiting = ['a', 'b'];
    render(waiting);
    await settle();
    // Its own dialog ends the quiet, which must not take the question away.
    quiet = false;
    expect(render(waiting).review?.workout.id).toBe('a');
    expect(render([...waiting]).review?.workout.id).toBe('a');

    nextPlanQuestion.mockRejectedValue(new Error('offline'));
    const left = ['b'];
    render(left);
    expect(render(left).review).toBeNull();
  });

  it('is not looked for again with every dialog closed once there was none', async () => {
    const waiting = ['a'];
    render(waiting);
    await settle();
    for (const now of [false, true, false, true]) { quiet = now; render(waiting); }
    expect(nextPlanQuestion).toHaveBeenCalledTimes(1);
    render(['a']);
    expect(nextPlanQuestion).toHaveBeenCalledTimes(2);
  });
});
