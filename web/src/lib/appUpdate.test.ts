import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAppUpdate, TAKEOVER_WAIT_MS } from './appUpdate';

describe('requested app update', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('reloads once when the new worker takes over', async () => {
    let takeover = () => {};
    const reload = vi.fn();
    await applyAppUpdate(async () => ({ waiting: {postMessage: vi.fn()} } as unknown as ServiceWorkerRegistration), listener => { takeover = listener; }, reload);
    takeover();
    vi.advanceTimersByTime(TAKEOVER_WAIT_MS * 2);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('still reloads when the takeover is never announced', async () => {
    const reload = vi.fn();
    await applyAppUpdate(async () => ({ waiting: {postMessage: vi.fn()} } as unknown as ServiceWorkerRegistration), () => undefined, reload);
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TAKEOVER_WAIT_MS);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('activates a waiting worker before allowing the registration helper to reload', async () => {
    const activate = vi.fn();
    const reload = vi.fn();
    const postMessage = vi.fn(() => expect(activate).toHaveBeenCalledOnce());
    await applyAppUpdate(async () => ({ waiting: {postMessage} } as unknown as ServiceWorkerRegistration), activate, reload);
    expect(activate).toHaveBeenCalledOnce();
    expect(postMessage).toHaveBeenCalledWith({type: 'SKIP_WAITING'});
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([undefined, { waiting: null }])('reloads when the update was already activated: %s', async registration => {
    const activate = vi.fn();
    const reload = vi.fn();
    await applyAppUpdate(async () => registration as ServiceWorkerRegistration | undefined, activate, reload);
    expect(activate).not.toHaveBeenCalled();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('still reloads when the browser cannot inspect the registration', async () => {
    const reload = vi.fn();
    await applyAppUpdate(async () => { throw new Error('unavailable'); }, () => undefined, reload);
    expect(reload).toHaveBeenCalledOnce();
  });
});
