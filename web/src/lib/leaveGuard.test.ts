import { describe, expect, it, vi } from 'vitest';
import { guardLeaving, leaveThen } from './leaveGuard';

describe('leaving a page that may hold unsaved work', () => {
  it('goes at once when nothing stands in the way', () => {
    const go = vi.fn();
    leaveThen(go);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('waits for the open page, and goes only when it says so', () => {
    const go = vi.fn();
    let held: (() => void) | null = null;
    const release = guardLeaving(next => { held = next; });
    leaveThen(go);
    expect(go).not.toHaveBeenCalled();
    held!();
    expect(go).toHaveBeenCalledTimes(1);
    release();
    leaveThen(go);
    expect(go).toHaveBeenCalledTimes(2);
  });

  it('lets an older page go without silencing the one that replaced it', () => {
    const go = vi.fn();
    const releaseFirst = guardLeaving(() => {});
    const releaseSecond = guardLeaving(() => {});
    releaseFirst();
    leaveThen(go);
    expect(go).not.toHaveBeenCalled();
    releaseSecond();
  });
});
