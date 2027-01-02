import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, ShellBootstrap } from '../types';
import { clearLaunchSnapshot, readLaunchSnapshot, readOpenWorkoutSnapshot, saveLaunchSnapshot, setAsideLaunchSnapshot, workoutWasOpen } from './launchSnapshot';

const storage = new Map<string, string>();
const now = Date.UTC(2026, 9, 27, 7, 0);
const day = 24 * 60 * 60 * 1000;

function shell(overrides: Partial<ShellBootstrap> = {}): ShellBootstrap {
  return {
    account: { id: 'owner', displayName: 'Owner' },
    preferences: { unit: 'kg', theme: 'dark', restAlerts: true },
    activeWorkout: null, activeProgram: null,
    nextWorkout: null, navigationCounts: { programs: 1, templates: 2 },
    ...overrides
  };
}

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); }
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('launch snapshot', () => {
  it('returns the summary saved by the same build', () => {
    saveLaunchSnapshot(shell(), now, '1.0.0+abc');
    expect(readLaunchSnapshot(now + day)).toMatchObject(shell());
  });

  it('reads a summary written by an earlier build, so the first launch after an update is not blank', () => {
    saveLaunchSnapshot(shell(), now, '1.0.0+abc');
    expect(readLaunchSnapshot(now)).toMatchObject(shell());
  });

  it('never reads a summary of another schema or one missing the parts the Overview needs', () => {
    saveLaunchSnapshot(shell(), now, 'v');
    const stored = JSON.parse(storage.get('workout-launch-snapshot')!);
    storage.set('workout-launch-snapshot', JSON.stringify({ ...stored, schema: stored.schema + 1 }));
    expect(readLaunchSnapshot(now)).toBeNull();
    const { navigationCounts: _omitted, ...incomplete } = stored.shell;
    storage.set('workout-launch-snapshot', JSON.stringify({ ...stored, shell: incomplete }));
    expect(readLaunchSnapshot(now)).toBeNull();
  });

  it('drops a summary older than two weeks or dated in the future', () => {
    saveLaunchSnapshot(shell(), now, 'v');
    expect(readLaunchSnapshot(now + 15 * day)).toBeNull();
    expect(readLaunchSnapshot(now - day)).toBeNull();
  });

  it('never opens on its own while a workout is open, so Overview never offers Start over a running session', () => {
    saveLaunchSnapshot(shell(), now, 'v');
    saveLaunchSnapshot(shell({ activeWorkout: { id: 'session' } as Session }), now, 'v');
    expect(readLaunchSnapshot(now)).toBeNull();
    saveLaunchSnapshot(shell(), now, 'v');
    setAsideLaunchSnapshot();
    expect(readLaunchSnapshot(now)).toBeNull();
    expect(workoutWasOpen()).toBe(true);
    saveLaunchSnapshot(shell(), now, 'v');
    expect(workoutWasOpen()).toBe(false);
  });

  it('is still there for the open workout of the same account, without that workout in it', () => {
    saveLaunchSnapshot(shell(), now, 'v');
    setAsideLaunchSnapshot();
    // Every later edit of the workout sets it aside again; the copy must survive that.
    setAsideLaunchSnapshot();
    expect(readOpenWorkoutSnapshot('owner', now)).toMatchObject(shell());
    expect(readOpenWorkoutSnapshot('someone-else', now)).toBeNull();
    saveLaunchSnapshot(shell({ activeWorkout: { id: 'session' } as Session }), now, 'v');
    expect(readOpenWorkoutSnapshot('owner', now)?.activeWorkout).toBeNull();
  });

  it('stands on its own again once the workout ends, leaving no older copy behind', () => {
    saveLaunchSnapshot(shell({ activeWorkout: { id: 'session' } as Session }), now, 'v');
    saveLaunchSnapshot(shell({ navigationCounts: { programs: 5, templates: 2 } }), now, 'v');
    expect(readLaunchSnapshot(now)?.navigationCounts.programs).toBe(5);
    expect([...storage.keys()]).toEqual(['workout-launch-snapshot']);
  });

  it('keeps the empty import list an earlier build reads after a rollback', () => {
    saveLaunchSnapshot(shell(), now, 'v');
    expect(readLaunchSnapshot(now)).toHaveProperty('imports', []);
  });

  it('is removed at sign-out and tolerates unreadable values', () => {
    saveLaunchSnapshot(shell(), now, 'v');
    setAsideLaunchSnapshot();
    clearLaunchSnapshot();
    expect(readLaunchSnapshot(now)).toBeNull();
    expect(storage.size).toBe(0);
    storage.set('workout-launch-snapshot', '{not json');
    expect(readLaunchSnapshot(now)).toBeNull();
  });

  it('falls back to the server when storage is unavailable', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); }
    });
    expect(() => saveLaunchSnapshot(shell(), now, 'v')).not.toThrow();
    expect(readLaunchSnapshot(now)).toBeNull();
  });
});
