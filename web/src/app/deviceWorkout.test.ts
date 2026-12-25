import { describe, expect, it } from 'vitest';
import type { Bootstrap, Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { deviceWorkout } from './deviceWorkout';

const session = (id: string, revision = 1): Session => ({ id, name: 'Upper A', active: true, revision, exercises: [], finishedAt: null } as unknown as Session);
const app = (activeWorkout: Session | null): Bootstrap => ({ account: { id: 'acc' }, activeWorkout } as unknown as Bootstrap);
const finish = { id: 'op', type: 'finish', finishedAt: '2026-12-25T10:00:00Z', revision: null, createdAt: '2026-12-25T10:00:00Z' };
const kept = (overrides: Partial<WorkoutRecoveryRecord> = {}): WorkoutRecoveryRecord =>
  ({ accountId: 'acc', sessionId: 's-1', draft: session('s-1', 3), operations: [], conflict: false, ...overrides } as unknown as WorkoutRecoveryRecord);

describe('deviceWorkout', () => {
  it('continues the copy on this device when the summary on screen was saved before the workout', () => {
    const record = kept();
    expect(deviceWorkout(app(null), record, false)).toMatchObject({ open: record.draft, session: record.draft, finished: null });
  });

  it('counts a finish waiting to sync as over, even while the server still has the workout open', () => {
    const record = kept({ operations: [finish] as never });
    const result = deviceWorkout(app(session('s-1')), record, false);
    expect(result.open).toBeNull();
    expect(result.finished).toMatchObject({ id: 's-1', active: false, finishedAt: finish.finishedAt });
    // The sheet can still open it, for a finish the server refuses.
    expect(result.session).toBe(record.draft);
  });

  it('still counts a finish that needs a review as over, so its time stops', () => {
    const record = kept({ operations: [finish] as never, conflict: true });
    expect(deviceWorkout(app(session('s-1')), record, false)).toMatchObject({ open: null, session: record.draft,
      finished: { active: false, finishedAt: finish.finishedAt } });
  });

  it('keeps another workout open on the server apart from the older copy here, until that is reviewed', () => {
    const record = kept({ operations: [finish] as never });
    const other = session('s-2');
    expect(deviceWorkout(app(other), record, false)).toMatchObject({ open: other, finished: null });
    expect(deviceWorkout(app(other), record, true).session).toBe(record.draft);
  });

  it('ignores a copy that belongs to another account', () => {
    expect(deviceWorkout(app(null), kept({ accountId: 'someone-else' }), false)).toEqual({ saved: null, session: null, open: null, finished: null });
  });
});
