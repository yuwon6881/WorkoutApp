import { describe, expect, it } from 'vitest';
import { RestTimer, isRestAlertOwner, remainingRestSeconds, shortenedRest } from './restTimer';
import { noteServerTime, resetServerClock } from './serverClock';

const alert = { sessionId: 'session-a', generation: 'generation-a' };
const owner = {
  accountId: 'account-a', sessionId: 'session-a', generation: 'generation-a',
  endsAt: 100, visible: true
};

describe('remaining rest duration', () => {
  it('never displays more than the prescribed duration when the screen tick predates a new deadline', () => {
    expect(remainingRestSeconds({ endsAt: 220_000, totalSeconds: 120, pausedRemainingMs: 0 }, 99_500)).toBe(120);
  });

  it('counts down from the deadline and preserves paused and extended durations', () => {
    expect(remainingRestSeconds({ endsAt: 220_000, totalSeconds: 120, pausedRemainingMs: 0 }, 115_100)).toBe(105);
    expect(remainingRestSeconds({ endsAt: 0, totalSeconds: 120, pausedRemainingMs: 30_100 }, 300_000)).toBe(31);
    expect(remainingRestSeconds({ endsAt: 250_000, totalSeconds: 150, pausedRemainingMs: 0 }, 100_000)).toBe(150);
    expect(remainingRestSeconds({ endsAt: 220_000, totalSeconds: 120, pausedRemainingMs: 0 }, 221_000)).toBe(0);
  });
});

describe('rest alert ownership', () => {
  it('matches only a visible, authenticated account timer for the same expired session and generation', () => {
    expect(isRestAlertOwner(owner, alert, 100)).toBe(true);
    expect(isRestAlertOwner({ ...owner, visible: false }, alert, 100)).toBe(false);
    expect(isRestAlertOwner({ ...owner, accountId: null }, alert, 100)).toBe(false);
    expect(isRestAlertOwner({ ...owner, sessionId: 'session-b' }, alert, 100)).toBe(false);
    expect(isRestAlertOwner({ ...owner, generation: 'generation-b' }, alert, 100)).toBe(false);
    expect(isRestAlertOwner({ ...owner, endsAt: 101 }, alert, 100)).toBe(false);
    expect(isRestAlertOwner({ ...owner, endsAt: 0 }, alert, 100)).toBe(false);
  });
});

describe('shortening a rest', () => {
  const running = { endsAt: 100_000, totalSeconds: 90, announced: false, generation: 'g', pausedRemainingMs: 0 };

  it('moves a running deadline earlier and keeps the total for the progress bar', () => {
    expect(shortenedRest(running, 15, 50_000)).toEqual({ ...running, endsAt: 85_000 });
  });

  it('ends the rest when the cut reaches the deadline', () => {
    expect(shortenedRest(running, 15, 90_000)).toBeNull();
  });

  it('shortens a paused rest by its remaining time', () => {
    const paused = { ...running, endsAt: 0, pausedRemainingMs: 40_000 };
    expect(shortenedRest(paused, 15, 0)).toEqual({ ...paused, pausedRemainingMs: 25_000 });
    expect(shortenedRest({ ...paused, pausedRemainingMs: 10_000 }, 15, 0)).toBeNull();
  });
});

describe('taking over a rest from another device', () => {
  const quiet = { notifications: false, sound: false, vibration: false, keepAwake: false };
  const timer = () => {
    const created = new RestTimer();
    created.setScope('account-a', 'session-a', quiet);
    return created;
  };
  const inTwoMinutes = () => new Date(Date.now() + 120_000).toISOString();

  it('counts down a newer rest started on the watch', () => {
    const rest = timer();
    const deadline = inTwoMinutes();
    rest.adoptServerRest({ generation: 'watch-1', status: 'running', deadlineUtc: deadline, pausedRemainingMs: null, durationMs: 120_000, originDeviceId: 'watch' });
    expect(rest.current.generation).toBe('watch-1');
    expect(rest.current.endsAt).toBe(Date.parse(deadline));
    expect(rest.current.totalSeconds).toBe(120);
    rest.skip();
  });

  it('leaves its own rest and an already ended one alone', () => {
    const rest = timer();
    rest.start(90, 'phone-1');
    const endsAt = rest.current.endsAt;
    rest.adoptServerRest({ generation: 'phone-1', status: 'running', deadlineUtc: inTwoMinutes(), pausedRemainingMs: null, durationMs: 120_000, originDeviceId: null });
    expect(rest.current.endsAt).toBe(endsAt);
    rest.adoptServerRest({ generation: 'watch-old', status: 'running', deadlineUtc: new Date(Date.now() - 1000).toISOString(), pausedRemainingMs: null, durationMs: 60_000, originDeviceId: 'watch' });
    expect(rest.current.generation).toBe('phone-1');
    rest.skip();
  });

  it('settles its own rest on the deadline the server placed when they differ slightly', () => {
    const rest = timer();
    rest.start(90, 'phone-1');
    const placed = rest.current.endsAt - 900;
    const server = { generation: 'phone-1', status: 'running' as const, deadlineUtc: new Date(placed).toISOString(), pausedRemainingMs: null, durationMs: 90_000, originDeviceId: null };
    rest.adoptServerRest(server);
    expect(rest.current.endsAt).toBe(placed);
    rest.adoptServerRest({ ...server, deadlineUtc: new Date(placed + 60).toISOString() });
    expect(rest.current.endsAt).toBe(placed);
    rest.skip();
  });

  it('counts a watch rest on this phone\'s clock when that clock is wrong', () => {
    // The phone is 1,200 ms ahead of the server.
    noteServerTime('8800 8800', 10_000, 10_000);
    const rest = timer();
    const deadline = inTwoMinutes();
    rest.adoptServerRest({ generation: 'watch-1', status: 'running', deadlineUtc: deadline, pausedRemainingMs: null, durationMs: 120_000, originDeviceId: 'watch' });
    expect(rest.current.endsAt).toBe(Date.parse(deadline) + 1_200);
    resetServerClock();
    rest.skip();
  });

  it('ends a rest it took from the server once another device skips it', () => {
    const rest = timer();
    rest.adoptServerRest({ generation: 'watch-1', status: 'running', deadlineUtc: inTwoMinutes(), pausedRemainingMs: null, durationMs: 120_000, originDeviceId: 'watch' });
    rest.adoptServerRest({ generation: null, status: 'idle', deadlineUtc: null, pausedRemainingMs: 0, durationMs: 0, originDeviceId: null });
    expect(rest.current.endsAt).toBe(0);
    expect(rest.current.generation).toBe('');
  });

  it('keeps the newest of several quick taps while the earlier ones are still being saved', async () => {
    const rest = timer();
    const at = (generation: string, seconds: number) => ({ generation, status: 'running' as const, deadlineUtc: new Date(started + seconds * 1000).toISOString(), pausedRemainingMs: null, durationMs: seconds * 1000, originDeviceId: null });
    rest.start(90, 'started');
    const started = rest.current.endsAt - 90_000;
    const saves: Array<() => void> = [];
    const tap = (generation: string) => {
      rest.extend(30, generation);
      return rest.whileSaving(() => new Promise<void>(resolve => { saves.push(resolve); }));
    };
    const first = tap('tap-1');
    const second = tap('tap-2');
    saves[0]();
    await first;
    // The first tap is read back from this device and from the server; the clock has moved past both.
    rest.setScope('account-a', 'session-a', quiet, at('tap-1', 120));
    rest.adoptServerRest(at('tap-1', 120));
    expect(rest.current.generation).toBe('tap-2');
    expect(rest.current.endsAt).toBe(started + 150_000);
    saves[1]();
    await second;
    rest.setScope('account-a', 'session-a', quiet, at('tap-2', 150));
    expect(rest.current.endsAt).toBe(started + 150_000);
    // Once nothing is on its way, a rest from another device is taken over again.
    rest.adoptServerRest(at('watch-1', 200));
    expect(rest.current.generation).toBe('watch-1');
    rest.skip();
  });

  it('does not bring back a rest that was skipped while its last change was being saved', async () => {
    const rest = timer();
    rest.start(90, 'started');
    rest.skip();
    let saved = () => {};
    const skip = rest.whileSaving(() => new Promise<void>(resolve => { saved = resolve; }));
    rest.adoptServerRest({ generation: 'started', status: 'running', deadlineUtc: inTwoMinutes(), pausedRemainingMs: null, durationMs: 90_000, originDeviceId: null });
    expect(rest.current.endsAt).toBe(0);
    saved();
    await skip;
  });

  it('takes over another device\'s rest again after a save fails', async () => {
    const rest = timer();
    rest.start(90, 'started');
    await expect(rest.whileSaving(() => Promise.reject(new Error('storage')))).rejects.toThrow('storage');
    rest.adoptServerRest({ generation: 'watch-1', status: 'running', deadlineUtc: inTwoMinutes(), pausedRemainingMs: null, durationMs: 120_000, originDeviceId: 'watch' });
    expect(rest.current.generation).toBe('watch-1');
    rest.skip();
  });

  it('ends a rest this page has not seen on the server, such as one restored on reopening', () => {
    const reopened = new RestTimer();
    reopened.setScope('account-a', 'session-a', quiet, { generation: 'before-reload', status: 'running', deadlineUtc: inTwoMinutes(), pausedRemainingMs: null, durationMs: 120_000, originDeviceId: null });
    expect(reopened.current.generation).toBe('before-reload');
    reopened.adoptServerRest({ generation: null, status: 'idle', deadlineUtc: null, pausedRemainingMs: 0, durationMs: 0, originDeviceId: null });
    expect(reopened.current.endsAt).toBe(0);
  });

  it('keeps a rest whose save is still on its way when the server reads idle', async () => {
    const rest = timer();
    rest.start(90, 'phone-unsent');
    let saved = () => {};
    const saving = rest.whileSaving(() => new Promise<void>(resolve => { saved = resolve; }));
    rest.adoptServerRest({ generation: null, status: 'idle', deadlineUtc: null, pausedRemainingMs: 0, durationMs: 0, originDeviceId: null });
    expect(rest.current.generation).toBe('phone-unsent');
    saved();
    await saving;
    rest.skip();
  });
});
