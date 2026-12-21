import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATES, defaultBar, loadBar, loadsPlates, steppedLoad } from './plateMath';

describe('loadBar', () => {
  it('loads each side heaviest plate first', () => {
    const load = loadBar(142.5, 20, DEFAULT_PLATES.kg);
    expect(load.perSide).toEqual([{ plate: 25, count: 2 }, { plate: 10, count: 1 }, { plate: 1.25, count: 1 }]);
    expect(load.total).toBe(142.5);
    expect(load.difference).toBe(0);
    expect(load.nextUp).toBeNull();
  });

  it('adds up small change plates exactly', () => {
    expect(loadBar(23.5, 20, [1.25, 0.5]).perSide).toEqual([{ plate: 1.25, count: 1 }, { plate: 0.5, count: 1 }]);
    expect(loadBar(225, 45, DEFAULT_PLATES.lb).perSide).toEqual([{ plate: 45, count: 2 }]);
  });

  it('falls short honestly and names the next loadable weight', () => {
    const load = loadBar(101, 20, DEFAULT_PLATES.kg);
    expect(load.total).toBe(100);
    expect(load.difference).toBe(-1);
    expect(load.nextUp).toBe(102.5);
  });

  it('uses only the plates switched on', () => {
    expect(loadBar(60, 20, [20, 5]).perSide).toEqual([{ plate: 20, count: 1 }]);
    expect(loadBar(70, 20, [20, 5]).perSide).toEqual([{ plate: 20, count: 1 }, { plate: 5, count: 1 }]);
    expect(loadBar(65, 20, [20, 5])).toMatchObject({ total: 60, difference: -5, nextUp: 70 });
  });

  it('loads the bar alone for a target at or under it', () => {
    expect(loadBar(15, 20, DEFAULT_PLATES.kg)).toMatchObject({ perSide: [], total: 20, difference: 5, nextUp: null });
  });

  it('does not report tiny fractional misses as exact', () => {
    expect(loadBar(100.004, 20, DEFAULT_PLATES.kg).difference).toBe(-0.004);
  });
});

describe('bar and step defaults', () => {
  it('starts from the bar the equipment uses', () => {
    expect(defaultBar('Barbell', 'kg')).toBe(20);
    expect(defaultBar('EZ-Bar', 'lb')).toBe(25);
    expect(defaultBar('Trap bar', 'kg')).toBe(25);
  });

  it('loads uneven plate sets exactly when any mix of them makes the target', () => {
    // Heaviest first would take a 25 and leave 5 unloadable; three 10s make it.
    expect(loadBar(80, 20, [25, 10])).toMatchObject({ perSide: [{ plate: 10, count: 3 }], total: 80, difference: 0 });
    expect(loadBar(50, 20, [25, 10])).toMatchObject({ total: 40, difference: -10, nextUp: 60 });
  });

  it('steps only between weights the plates can make', () => {
    // With 25s and 10s a side can hold 10, 20, 25, 30, 35, 40, 45, 50 ...
    expect(steppedLoad(20, 20, [25, 10], 1)).toBe(40);
    expect(steppedLoad(60, 20, [25, 10], 1)).toBe(70);
    expect(steppedLoad(70, 20, [25, 10], 1)).toBe(80);
    expect(steppedLoad(70, 20, [25, 10], -1)).toBe(60);
    expect(steppedLoad(40, 20, [25, 10], -1)).toBe(20);
    // A typed weight between loadable totals steps to the one on that side.
    expect(steppedLoad(63, 20, [25, 10], 1)).toBe(70);
    expect(steppedLoad(63, 20, [25, 10], -1)).toBe(60);
    expect(steppedLoad(100, 20, DEFAULT_PLATES.kg, 1)).toBe(102.5);
    expect(steppedLoad(100, 20, DEFAULT_PLATES.kg, -1)).toBe(97.5);
    expect(steppedLoad(15, 20, DEFAULT_PLATES.kg, -1)).toBe(20);
    expect(steppedLoad(15, 20, DEFAULT_PLATES.kg, 1)).toBe(20);
  });
});

describe('loadsPlates', () => {
  it('follows the catalog equipment, and the name before the library loads', () => {
    expect(loadsPlates('Barbell', 'Bench press')).toBe(true);
    expect(loadsPlates('Dumbbell', 'Barbell-like press')).toBe(false);
    expect(loadsPlates(undefined, 'Pause Barbell Bench Press')).toBe(true);
    expect(loadsPlates(undefined, 'Romanian Deadlift')).toBe(true);
    expect(loadsPlates(undefined, 'Smith machine squat')).toBe(false);
    expect(loadsPlates(undefined, 'Lat pulldown')).toBe(false);
  });
});
