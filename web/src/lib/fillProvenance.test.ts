import { describe, expect, it } from 'vitest';
import type { LoggedSet, Session, SetPrescription } from '../types';
import { emptyProvenance, restoredProvenance, storedProvenance } from './fillProvenance';
import { withLoggedSetEdit } from './liveAdjustment';

const plan: SetPrescription = {
  repMin: 8, repMax: 10, targetRpe: null, restSeconds: 120, tempo: null, loadText: null, notes: null,
  repsText: null, restText: null, rir: '2', warmup: false, repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted'
};
const suggestion = { suggestedLoadKg: 60, suggestedReps: 10, reason: 'Progress.', sourceSessionId: 'last', sourceDate: '2026-10-05T10:00:00Z',
  progressionMode: 'normal', nutritionContextRevision: null, isBodyweightAdjustment: false, suggestedSystemLoadKg: null, resistanceMode: 'external' } as const;
const set = (id: string, position: number): LoggedSet => ({ id, position, weightKg: 60, reps: 10, rpe: 8, rir: '2', done: false, warmup: false, suggestion });
const draft = (): Session => ({ id: 's', exercises: [{
  id: 'e', exerciseId: 'bench', name: 'Bench', loadModel: 'external', sets: ['a', 'b', 'c', 'd'].map(set), prescription: [plan, plan, plan, plan]
}] } as unknown as Session);
const edit = (session: Session, si: number, patch: Partial<LoggedSet>, log = emptyProvenance()) =>
  withLoggedSetEdit(session, 0, si, patch, [], 'kg', true, log.filled, log.copied, { stepKg: 2.5, availableLoadsKg: null }, log.manual)!;
const hard = { done: true, reps: 6, rpe: 10, rir: '0' };

describe('fill provenance', () => {
  it('leaves a set alone once the lifter typed into it, even when the value equals the fill', () => {
    const log = emptyProvenance();
    const typed = edit(draft(), 2, { weightKg: 60 }, log);
    expect(log.manual.get('c')).toEqual(new Set(['weightKg']));
    const next = edit(typed, 0, hard, log);
    expect(next.exercises[0].sets[1].weightKg).not.toBe(60);
    expect(next.exercises[0].sets[2]).toMatchObject({ weightKg: 60, reps: 10 });
  });

  it('keeps a typed effort while still moving the load and reps the app filled', () => {
    const log = emptyProvenance();
    const typed = edit(draft(), 2, { rpe: 9, rir: '1' }, log);
    const next = edit(typed, 0, hard, log);
    const third = next.exercises[0].sets[2];
    expect(third.weightKg !== 60 || third.reps !== 10).toBe(true);
    expect(third).toMatchObject({ rpe: 9, rir: '1' });
  });

  it('survives a restart: a fill restored from the device is still the app\'s to move', () => {
    const log = emptyProvenance();
    const first = edit(draft(), 0, hard, log);
    const filledB = first.exercises[0].sets[1];
    expect(log.filled.has('b')).toBe(true);
    const ids = new Set(first.exercises[0].sets.map(s => s.id));
    const stored = JSON.parse(JSON.stringify(storedProvenance(log, ids)));
    const restored = restoredProvenance(stored, ids);
    // Unticking the hard set takes its lesson back: the restored fill returns to the plan.
    const undone = edit(first, 0, { done: false }, restored);
    expect(undone.exercises[0].sets[1]).not.toEqual(filledB);
    expect(undone.exercises[0].sets[1].weightKg).toBe(60);
    // Without the restored log the same fill reads as typed and is stranded.
    const stranded = edit(first, 0, { done: false });
    expect(stranded.exercises[0].sets[1]).toEqual(filledB);
  });

  it('keeps only this workout\'s sets', () => {
    const log = emptyProvenance();
    log.copied.set('gone', 40);
    log.manual.set('a', new Set(['reps']));
    const stored = storedProvenance(log, new Set(['a']));
    expect(stored).toEqual({ filled: {}, copied: {}, manual: { a: ['reps'] } });
    expect(restoredProvenance(undefined, new Set(['a'])).manual.size).toBe(0);
  });

  it('persists and restores remembered AMRAP targets only for sets in this workout', () => {
    const log = emptyProvenance();
    log.amrap.set('a', { targetRpe: null, rir: '2', rpeSource: 'extracted', repsText: '8-10' });
    log.amrap.set('gone', { targetRpe: 8, rir: null, rpeSource: 'extracted', repsText: null });
    const stored = JSON.parse(JSON.stringify(storedProvenance(log, new Set(['a']))));
    expect(stored).toEqual({
      filled: {}, copied: {}, manual: {},
      amrap: { a: { targetRpe: null, rir: '2', rpeSource: 'extracted', repsText: '8-10' } }
    });
    const restored = restoredProvenance(stored, new Set(['a']));
    expect(restored.amrap.get('a')).toEqual({ targetRpe: null, rir: '2', rpeSource: 'extracted', repsText: '8-10' });
    expect(restored.amrap.has('gone')).toBe(false);
  });
});
