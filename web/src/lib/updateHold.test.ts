import { describe, expect, it, vi } from 'vitest';
import { guardLeaving } from './leaveGuard';
import { holdUpdate, onUpdateHoldChange, updateHeld } from './updateHold';

describe('work that an app update waits for', () => {
  it('waits until everything that holds it has let go', () => {
    expect(updateHeld()).toBe(false);
    const releaseToken = holdUpdate();
    const releaseCode = holdUpdate();
    releaseToken();
    releaseToken();
    expect(updateHeld()).toBe(true);
    releaseCode();
    expect(updateHeld()).toBe(false);
  });

  it('waits while a program is being built or edited', () => {
    const release = guardLeaving(() => {});
    expect(updateHeld()).toBe(true);
    release();
    expect(updateHeld()).toBe(false);
  });

  it('tells the shell about both, until it stops listening', () => {
    const heard = vi.fn();
    const stop = onUpdateHoldChange(heard);
    holdUpdate()();
    guardLeaving(() => {})();
    expect(heard).toHaveBeenCalledTimes(4);
    stop();
    holdUpdate()();
    guardLeaving(() => {})();
    expect(heard).toHaveBeenCalledTimes(4);
  });
});
