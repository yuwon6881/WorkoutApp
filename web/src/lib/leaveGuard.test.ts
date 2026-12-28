import { describe, expect, it, vi } from 'vitest';
import { guardLeaving, leaveThen, leavingGuarded, onLeaveGuardChange } from './leaveGuard';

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

  it('says whether an editor is open, and tells whoever waits for it to close', () => {
    const heard = vi.fn();
    const stop = onLeaveGuardChange(heard);
    expect(leavingGuarded()).toBe(false);
    const release = guardLeaving(() => {});
    expect(leavingGuarded()).toBe(true);
    release();
    expect(leavingGuarded()).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    guardLeaving(() => {})();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
