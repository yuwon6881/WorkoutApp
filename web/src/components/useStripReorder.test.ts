import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeyboardEvent, RefObject } from 'react';
import type { Session, SessionExercise } from '../types';
import { blankPrescription, withExerciseMoved } from '../lib/workoutDraft';

vi.mock('react', () => ({
  useState: <T>(initial: T | (() => T)) => [typeof initial === 'function' ? (initial as () => T)() : initial, () => undefined] as const,
  useRef: <T>(initial: T) => ({ current: initial }),
  useEffect: () => undefined,
  useLayoutEffect: () => undefined
}));

const { previewOrder, shiftFor, useStripReorder } = await import('./useStripReorder');

// Four tabs, 150px wide (the second is 200px), 4px apart.
const widths = [150, 200, 150, 150];
const lefts = [0, 154, 358, 512];

describe('shiftFor', () => {
  it('slides the tabs a held tab passes over by its width and gap', () => {
    const drag = { from: 0, to: 2 };
    expect([1, 2, 3].map(index => shiftFor(index, drag, widths, lefts))).toEqual([-154, -154, 0]);
    const back = { from: 3, to: 1 };
    expect([0, 1, 2].map(index => shiftFor(index, back, widths, lefts))).toEqual([0, 154, 154]);
  });

  it('lands a dropped tab exactly where the tabs it passed made room', () => {
    // Moving right, its right edge meets the old right edge of the last tab passed.
    expect(shiftFor(0, { from: 0, to: 2 }, widths, lefts)).toBe(358 + 150 - 150);
    // Moving left, its left edge takes the left edge of the first tab passed.
    expect(shiftFor(3, { from: 3, to: 1 }, widths, lefts)).toBe(154 - 512);
    expect(shiftFor(1, { from: 1, to: 1 }, widths, lefts)).toBe(0);
  });

  it('matches the order the drop commits', () => {
    expect(previewOrder(4, { from: 0, to: 2 })).toEqual([1, 2, 0, 3]);
  });
});

function makeSession(items: Array<[id: string, sequenceGroup: string]>): Session {
  const exercises: SessionExercise[] = items.map(([id, sequenceGroup], position) => ({
    id, exerciseId: `ex-${id}`, name: id, position, note: '', sequenceGroup,
    substitutions: [], progression: null, prescription: [blankPrescription()], sets: []
  }));
  return {
    id: 'w1', templateId: null, programId: null, name: 'Workout', note: '', active: true,
    startedAt: '2026-12-25T08:00:00.000Z', finishedAt: null, revision: 1, volumeKg: null,
    completedSets: 0, warmupSets: 0, exercises
  };
}

function makeHarness(initial: Array<[id: string, sequenceGroup: string]>, allowMove = true) {
  let session = makeSession(initial);
  let focusedId: string | null = null;
  const frames: FrameRequestCallback[] = [];

  const nodes = () => session.exercises.map((exercise, index) => {
    const attrs = new Map<string, string>([
      ['data-strip-index', String(index)],
      ['data-strip-id', exercise.id]
    ]);
    return {
      getAttribute: (name: string) => attrs.get(name) ?? null,
      focus: () => { focusedId = exercise.id; }
    } as unknown as HTMLElement;
  });

  const scroller = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    querySelector: (selector: string) => {
      const indexMatch = /^\[data-strip-index="(\d+)"\]$/.exec(selector);
      if (indexMatch) return nodes()[Number(indexMatch[1])] ?? null;
      return null;
    },
    querySelectorAll: (selector: string) => selector === '[data-strip-id]' ? nodes() : []
  } as unknown as HTMLDivElement;

  const scrollerRef: RefObject<HTMLDivElement | null> = { current: scroller };
  const onMove = (from: number, to: number) => {
    if (!allowMove) return;
    session = withExerciseMoved(session, from, to);
  };

  const render = () => useStripReorder({ scrollerRef, ids: session.exercises.map(exercise => exercise.id), onMove });

  const pressAltArrow = (id: string, key: 'ArrowLeft' | 'ArrowRight') => {
    focusedId = id;
    const index = session.exercises.findIndex(exercise => exercise.id === id);
    const props = render().itemProps(index);
    const event = { altKey: true, key, preventDefault: vi.fn() } as unknown as KeyboardEvent<HTMLElement>;
    props.onKeyDown(event);
    while (frames.length) frames.shift()!(0);
  };

  return {
    frames,
    pressAltArrow,
    order: () => session.exercises.map(exercise => exercise.id),
    focused: () => focusedId
  };
}

describe('useStripReorder keyboard focus', () => {
  const activeFrames: FrameRequestCallback[][] = [];

  beforeEach(() => {
    vi.stubGlobal('window', {
      requestAnimationFrame: (cb: FrameRequestCallback) => {
        activeFrames[activeFrames.length - 1]?.push(cb);
        return 1;
      },
      cancelAnimationFrame: () => undefined,
      clearTimeout: () => undefined,
      setTimeout: () => 1,
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    });
  });

  afterEach(() => {
    activeFrames.length = 0;
    vi.unstubAllGlobals();
  });

  it('keeps focus on X when Alt+Left and Alt+Right jump past a superset', () => {
    const harness = makeHarness([['A1', 'A1'], ['A2', 'A2'], ['X', ''], ['Y', '']]);
    activeFrames.push(harness.frames);

    harness.pressAltArrow('X', 'ArrowLeft');
    expect(harness.order()).toEqual(['X', 'A1', 'A2', 'Y']);
    expect(harness.focused()).toBe('X');

    harness.pressAltArrow('X', 'ArrowRight');
    expect(harness.order()).toEqual(['A1', 'A2', 'X', 'Y']);
    expect(harness.focused()).toBe('X');
  });

  it('keeps focus on the last partner of the first superset when moving past a second superset', () => {
    const harness = makeHarness([['A1', 'A1'], ['A2', 'A2'], ['B1', 'B1'], ['B2', 'B2']]);
    activeFrames.push(harness.frames);

    harness.pressAltArrow('A2', 'ArrowRight');
    expect(harness.order()).toEqual(['B1', 'B2', 'A1', 'A2']);
    expect(harness.focused()).toBe('A2');
  });

  it('keeps focus where it was when a move is refused', () => {
    const harness = makeHarness([['A1', 'A1'], ['A2', 'A2'], ['X', ''], ['Y', '']], false);
    activeFrames.push(harness.frames);

    harness.pressAltArrow('X', 'ArrowLeft');
    expect(harness.order()).toEqual(['A1', 'A2', 'X', 'Y']);
    expect(harness.focused()).toBe('X');
  });
});
