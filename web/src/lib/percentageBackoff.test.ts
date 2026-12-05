import { describe, expect, it } from 'vitest';
import type { LoggedSet, Session, SetPrescription } from '../types';
import { emptyProvenance } from './fillProvenance';
import { withLiveAdjustment, withLoggedSetEdit } from './liveAdjustment';

// A top set followed by back-offs at 85% of it: the program prescribes the back-off load from the top
// set the lifter actually lifts today, so nothing in the logger may guess or carry one in.
const plan = (patch: Partial<SetPrescription> = {}): SetPrescription => ({
  repMin: 3, repMax: 3, targetRpe: 8, restSeconds: 180, tempo: null, loadText: null, notes: null,
  repsText: null, restText: null, rir: null, warmup: false, repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted', ...patch
});
const top = plan({ loadText: '85% 1RM', notes: 'Top set' });
const backoff = plan({ repMin: 5, repMax: 5, loadText: '85% of your top set' });
const suggestion = (load: number | null, reps: number) => ({ suggestedLoadKg: load, suggestedReps: reps, reason: '', sourceSessionId: 'last',
  sourceDate: '2026-10-05T10:00:00Z', progressionMode: 'normal', nutritionContextRevision: null, isBodyweightAdjustment: false,
  suggestedSystemLoadKg: null, resistanceMode: 'external' } as const);
const set = (id: string, position: number, load: number | null, reps: number): LoggedSet =>
  ({ id, position, weightKg: load, reps, rpe: null, rir: null, done: false, warmup: false, suggestion: suggestion(load, reps) });
const draft = (): Session => ({ id: 's', exercises: [{
  id: 'e', exerciseId: 'squat', name: 'Squat', loadModel: 'external',
  sets: [set('top', 0, 170, 3), set('b1', 1, null, 5), set('b2', 2, null, 5)], prescription: [top, backoff, backoff]
}] } as unknown as Session);
const grid = { stepKg: 2.5, availableLoadsKg: null };
const edit = (session: Session, si: number, patch: Partial<LoggedSet>, log = emptyProvenance()) =>
  withLoggedSetEdit(session, 0, si, patch, [], 'kg', true, log.filled, log.copied, grid, log.manual)!;

describe('percentage back-off sets', () => {
  it('never copy or re-aim a load into a back-off when the top set is logged, heavy or light', () => {
    for (const logged of [{ weightKg: 180, reps: 3, rpe: 9.5 }, { weightKg: 160, reps: 5, rpe: 6 }]) {
      const next = edit(draft(), 0, { ...logged, done: true });
      expect(next.exercises[0].sets.slice(1).map(s => s.weightKg)).toEqual([null, null]);
    }
  });

  it('keep the back-off load the lifter typed through later top-set edits and an increment change', () => {
    const log = emptyProvenance();
    let session = edit(draft(), 1, { weightKg: 145 }, log);
    session = edit(session, 0, { done: true, weightKg: 175, reps: 2, rpe: 10 }, log);
    session = withLiveAdjustment(session, 0, null, { stepKg: 5, availableLoadsKg: null }, true, log.filled, log.copied, false, log.manual);
    expect(session.exercises[0].sets[1].weightKg).toBe(145);
    expect(session.exercises[0].sets[2].weightKg).toBeNull();
  });
});
