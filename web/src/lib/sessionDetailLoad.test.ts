import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import { api, ApiError } from './api';
import { viewReadCache } from './viewReadCache';
import {
  cacheSessionDetail,
  forgetSessionDetail,
  loadSessionDetail,
  readCachedSessionDetail,
  setSessionDetailAccount,
  usableCachedSessionDetail
} from './sessionDetailLoad';

function finishedSession(id: string, revision = 2): Session {
  return {
    id,
    name: 'Push A',
    revision,
    active: false,
    startedAt: '2026-10-27T10:00:00Z',
    finishedAt: '2026-10-27T10:50:00Z',
    pausedAt: null,
    pausedSeconds: 0,
    note: '',
    completedSets: 3,
    exercises: [{ id: 'se-1', name: 'Bench Press', sets: [] }]
  } as unknown as Session;
}

function setOnline(online: boolean) {
  vi.stubGlobal('navigator', { onLine: online });
}

afterEach(() => {
  forgetSessionDetail();
  setSessionDetailAccount(null);
  viewReadCache.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sessionDetailLoad', () => {
  it('persists fetched finished sessions and serves the named revision from the read cache', async () => {
    setSessionDetailAccount('acc-1');
    const session = finishedSession('s-1');
    const spy = vi.spyOn(api, 'getWorkout').mockResolvedValue(session);

    expect(await loadSessionDetail('s-1', { revision: 2 })).toEqual(session);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(readCachedSessionDetail('s-1')).toEqual(session);

    forgetSessionDetail();
    expect(await loadSessionDetail('s-1', { revision: 2 })).toEqual(session);
    expect(spy).toHaveBeenCalledTimes(1);

    // Switching accounts isolates cached session details.
    setSessionDetailAccount('acc-2');
    expect(readCachedSessionDetail('s-1')).toBeNull();
  });

  it('reads the server when the list names a newer revision than the device copy', async () => {
    setSessionDetailAccount('acc-1');
    setOnline(true);
    cacheSessionDetail(finishedSession('s-3', 2));
    const edited = finishedSession('s-3', 3);
    const spy = vi.spyOn(api, 'getWorkout').mockResolvedValue(edited);

    expect(usableCachedSessionDetail('s-3', { revision: 3 })).toBeNull();
    expect(await loadSessionDetail('s-3', { revision: 3 })).toEqual(edited);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(readCachedSessionDetail('s-3', { revision: 3 })).toEqual(edited);
  });

  it('opens any device copy while offline and falls back to it when the server cannot be reached', async () => {
    setSessionDetailAccount('acc-1');
    cacheSessionDetail(finishedSession('s-4', 2));

    setOnline(false);
    expect(usableCachedSessionDetail('s-4', { revision: 5 })?.revision).toBe(2);

    vi.restoreAllMocks();
    setOnline(true);
    vi.spyOn(api, 'getWorkout').mockRejectedValue(new ApiError('Offline', 0));
    expect((await loadSessionDetail('s-4')).revision).toBe(2);
  });

  it('does not show a device copy the server refuses', async () => {
    setSessionDetailAccount('acc-1');
    setOnline(true);
    cacheSessionDetail(finishedSession('s-5', 2));
    vi.spyOn(api, 'getWorkout').mockRejectedValue(new ApiError('Not found', 404));

    await expect(loadSessionDetail('s-5')).rejects.toThrow('Not found');
  });

  it('evicts cached session details when forgotten after deletion', () => {
    setSessionDetailAccount('acc-1');
    cacheSessionDetail(finishedSession('s-2'));
    expect(readCachedSessionDetail('s-2')?.id).toBe('s-2');

    forgetSessionDetail('s-2');
    expect(readCachedSessionDetail('s-2')).toBeNull();
  });
});
