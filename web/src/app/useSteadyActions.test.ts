import { beforeEach, describe, expect, it, vi } from 'vitest';

// The same two cells from one drawing to the next, as React keeps them.
const cells = vi.hoisted(() => ({ values: [] as unknown[], next: 0 }));
vi.mock('react', () => {
  const cell = <T>(make: () => T) => {
    const index = cells.next++;
    if (!(index in cells.values)) cells.values[index] = make();
    return cells.values[index] as T;
  };
  return {
    useRef: <T>(initial: T) => cell(() => ({ current: initial })),
    useState: <T>(initial: () => T) => [cell(initial)]
  };
});
const { useSteadyActions } = await import('./useSteadyActions');

const draw = (add: (value: number) => number) => { cells.next = 0; return useSteadyActions({ add }); };

describe('the actions a page is given', () => {
  beforeEach(() => { cells.values = []; });

  it('stay the same functions while doing what their newest version does', () => {
    const first = draw(value => value + 1);
    const again = draw(value => value + 10);
    expect(again).toBe(first);
    expect(first.add(1)).toBe(11);
  });
});
