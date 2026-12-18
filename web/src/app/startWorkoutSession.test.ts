import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bootstrap, Session } from '../types';

const mocks = vi.hoisted(() => ({
  startWorkout: vi.fn(),
  getRecovery: vi.fn(),
  startRecovery: vi.fn()
}));

vi.mock('../lib/api', () => ({ api: { startWorkout: mocks.startWorkout } }));
vi.mock('../lib/workoutRecoveryReads', () => ({ getRecovery: mocks.getRecovery }));
vi.mock('../lib/workoutRecoveryAccess', () => ({ startRecovery: mocks.startRecovery }));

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
