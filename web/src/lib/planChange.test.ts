import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import { describePlanChanges, isPlanChangeNotice, planChange, planChangeNotice } from './planChange';
import type { WorkoutRecoveryRecord } from './workoutRecovery';

const session = (sets: { done: boolean; warmup?: boolean }[] = [], rest: Partial<Session> = {}) =>
  ({ id: 's', templateId: 'day', exercises: [{ sets }], ...rest }) as unknown as Session;
const record = (draft: Session, operations: { type: string }[] = []) => ({ draft, operations }) as unknown as WorkoutRecoveryRecord;
const older = session([{ done: false }]);
const changed = session([{ done: false }], { planChanges: ['Row'] });

describe('planChange', () => {
  it('asks while the workout is under way, logged sets or not, and leaves a finished one as it was done', () => {
    expect(planChange(older, changed, record(older))).toBe('ask');
    expect(planChange(older, changed, record(session([{ done: true }])))).toBe('ask');
    expect(planChange(older, changed, record(session([{ done: true }]), [{ type: 'finish' }]))).toBe('kept');
  });

  it('counts a plan that only changed places, and says nothing about the same plan', () => {
    expect(planChange(older, session([], { planChanges: [] }), record(older))).toBe('ask');
    expect(planChange(older, session(), record(older))).toBeNull();
  });

  it('saves the workout on its own once its day is over, and only says so when that happens', () => {
    const alone = session([], { templateId: null });
    expect(planChange(older, alone, record(older))).toBe('separate');
    expect(planChange(alone, alone, record(older))).toBeNull();
  });

  it('names what changed in one short line', () => {
    expect(describePlanChanges([])).toBe('The exercises are in a new order.');
    expect(describePlanChanges(['Row'])).toBe('What changed: Row.');
    expect(describePlanChanges(['Bench press', 'Row'])).toBe('What changed: Bench press and Row.');
    expect(describePlanChanges(['Bench press', 'Row', 'Curl'])).toBe('What changed: Bench press, Row and Curl.');
    expect(describePlanChanges(['Bench press', 'Row', 'Curl', 'Dip', 'Squat'])).toBe('What changed: Bench press, Row and 3 more.');
  });

  it('tells its notes apart from a failure', () => {
    expect(isPlanChangeNotice(planChangeNotice.kept)).toBe(true);
    expect(isPlanChangeNotice('Could not save.')).toBe(false);
  });
});
