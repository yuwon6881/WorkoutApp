import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bootstrap, Session } from '../types';

const mocks = vi.hoisted(() => ({
  startWorkout: vi.fn(),
  getRecovery: vi.fn(),
  startRecovery: vi.fn()
}));

vi.mock('../lib/api', () => ({
  api: { startWorkout: mocks.startWorkout },
  ApiError: class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }
}));
vi.mock('../lib/workoutRecoveryReads', () => ({ getRecovery: mocks.getRecovery }));
vi.mock('../lib/workoutRecoveryAccess', () => ({ startRecovery: mocks.startRecovery }));

import { ApiError } from '../lib/api';
import { unansweredStart } from '../lib/unansweredStart';
import { startWorkoutSession } from './startWorkoutSession';

const data = {
  account: { id: 'account-1', displayName: 'Lifter' },
  preferences: { unit: 'kg' }
} as unknown as Bootstrap;
const emptySession = { id: 'session-1', templateId: null, name: 'Evening workout', active: true, exercises: [] } as unknown as Session;
const prepared = { id: 'prepared-1', templateId: 'template-1', name: 'Push', active: true, exercises: [] } as unknown as Session;
const current = () => true;

describe('startWorkoutSession with no template', () => {
  beforeEach(() => {
    mocks.getRecovery.mockResolvedValue(null);
    mocks.startRecovery.mockResolvedValue({ sessionId: 'session-1' });
    mocks.startWorkout.mockResolvedValue(emptySession);
    vi.stubGlobal('navigator', { onLine: true });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

  it('starts an empty named workout on the server and keeps it for recovery', async () => {
    const result = await startWorkoutSession(data, null, prepared, true, current, 'Evening workout');

    expect(mocks.startWorkout).toHaveBeenCalledWith(null, 'Evening workout');
    expect(result).toEqual({ existing: false, session: emptySession, recovery: { sessionId: 'session-1' } });
    expect(mocks.startRecovery).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'session-1', draft: emptySession, activeIndex: 0 }));
    expect(mocks.startRecovery.mock.calls[0][0]).not.toHaveProperty('pendingStart');
  });

  it('needs a connection, because exercises are added online', async () => {
    vi.stubGlobal('navigator', { onLine: false });
    await expect(startWorkoutSession(data, null, prepared, true, current, 'Evening workout'))
      .rejects.toThrow('Connect to start an empty workout.');
    await expect(startWorkoutSession(data, null, null, false, current, 'Evening workout'))
      .rejects.toThrow('Connect to start an empty workout.');
    expect(mocks.startWorkout).not.toHaveBeenCalled();
  });

  it('opens an open workout instead of starting a second one', async () => {
    const prior = { draft: { active: true } };
    mocks.getRecovery.mockResolvedValue(prior);
    expect(await startWorkoutSession(data, null, null, true, current, 'Evening workout')).toEqual({ existing: true, recovery: prior });
    expect(mocks.startWorkout).not.toHaveBeenCalled();
  });
});

describe('startWorkoutSession after a start that got no answer', () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => { kept.set(key, value); },
      removeItem: (key: string) => { kept.delete(key); }
    });
    vi.stubGlobal('navigator', { onLine: true });
    mocks.getRecovery.mockResolvedValue(null);
    mocks.startRecovery.mockImplementation(async (record: object) => record);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

  const startOnline = () => startWorkoutSession(data, 'template-1', null, true, current);
  const startSavedCopy = () => startWorkoutSession(data, 'template-1', prepared, false, current);

  it('names it when the saved copy is started instead, so the server can drop the empty one', async () => {
    mocks.startWorkout.mockRejectedValue(new ApiError('Can\'t reach the server.', 0));
    await expect(startOnline()).rejects.toThrow();
    const lost = mocks.startWorkout.mock.calls[0][2];
    expect(lost).toEqual(expect.any(String));

    await startSavedCopy();
    expect(mocks.startRecovery).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'prepared-1', pendingStart: true, unansweredStart: lost }));
    // Kept with the workout from here on, not for the next one.
    expect(unansweredStart('account-1', 'template-1')).toBeUndefined();
  });

  it('keeps a start the server failed on, which may have been saved before it failed', async () => {
    mocks.startWorkout.mockRejectedValue(new ApiError('Something went wrong.', 503));
    await expect(startOnline()).rejects.toThrow();
    expect(unansweredStart('account-1', 'template-1')).toBe(mocks.startWorkout.mock.calls[0][2]);
  });

  it('forgets a start that was answered, whether it was taken or refused', async () => {
    mocks.startWorkout.mockResolvedValueOnce({ ...emptySession, templateId: 'template-1' });
    await startOnline();
    expect(unansweredStart('account-1', 'template-1')).toBeUndefined();
    mocks.startWorkout.mockRejectedValueOnce(new ApiError('That slot is a rest day.', 409));
    await expect(startOnline()).rejects.toThrow();
    expect(unansweredStart('account-1', 'template-1')).toBeUndefined();
  });

  it('never names a start of another plan or another account', async () => {
    mocks.startWorkout.mockRejectedValue(new ApiError('Can\'t reach the server.', 0));
    await expect(startOnline()).rejects.toThrow();
    expect(unansweredStart('account-1', 'template-2')).toBeUndefined();
    expect(unansweredStart('account-2', 'template-1')).toBeUndefined();
  });
});
