import { describe, expect, it } from 'vitest';
import type { Session, NutritionTrainingContext, SessionExercise } from '../types';
import { getProgressionSummary } from './progressionSummary';

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'test-session',
    templateId: null,
    programId: null,
    name: 'Workout A',
    note: '',
    active: true,
    startedAt: '2026-03-30T10:00:00Z',
    finishedAt: null,
    revision: 1,
    exercises: [],
    volumeKg: 0,
    completedSets: 0,
    warmupSets: 0,
    ...overrides
  };
}

function makeNutrition(overrides: Partial<NutritionTrainingContext> = {}): NutritionTrainingContext {
  return {
    subject: 'user-1',
    revision: 1,
    timeZone: 'UTC',
    effectiveGoal: 'gain',
    phaseComplete: false,
    targetRatePercent: null,
    observedLossRatePercent: null,
    observedWindowDays: null,
    scaleWeightKg: 80,
    scaleWeightDate: null,
    trendWeightKg: 80,
    trendWeightDate: null,
    retrievedAt: '2026-03-30T10:00:00Z',
    confirmed: true,
    ...overrides
  };
}

describe('getProgressionSummary', () => {
  it('returns null for an empty session with no nutrition context', () => {
    const session = makeSession();
    expect(getProgressionSummary(session)).toBeNull();
  });

  it('formats gain goal with normal progression', () => {
    const session = makeSession({
      nutritionContext: makeNutrition({ effectiveGoal: 'gain' })
    });
    const summary = getProgressionSummary(session);
    expect(summary).not.toBeNull();
    expect(summary?.label).toBe('Gain goal · Normal progression');
    expect(summary?.mode).toBe('normal');
    expect(summary?.reason).toBe('Targets follow your recorded reps and effort.');
  });

  it('formats maintenance goal with normal progression', () => {
    const session = makeSession({
      nutritionContext: makeNutrition({ effectiveGoal: 'maintain' })
    });
    const summary = getProgressionSummary(session);
    expect(summary?.label).toBe('Maintenance goal · Normal progression');
    expect(summary?.mode).toBe('normal');
    expect(summary?.reason).toBe('Targets follow your recorded reps and effort.');
  });

  it.each([
    ['maintain', 0.6, 14, 'conservative'],
    ['gain', 0.5, 21, 'conservative'],
    ['gain', 0.49, 21, 'normal'],
    ['maintain', 0.6, 7, 'normal'],
    ['maintain', -0.4, 21, 'normal'],
    ['maintain', null, null, 'normal']
  ] as const)('mirrors the server guard for an unplanned loss on a %s goal (%s%%/wk over %s days)', (goal, rate, days, mode) => {
    const summary = getProgressionSummary(makeSession({
      nutritionContext: makeNutrition({ effectiveGoal: goal, observedLossRatePercent: rate, observedWindowDays: days })
    }));
    expect(summary?.mode).toBe(mode);
    if (mode === 'conservative') {
      expect(summary?.reason).toBe(`Your weigh-ins show a loss of ${rate!.toFixed(2)}% a week. Weight goes up after you reach the top of the range twice.`);
    }
  });

  it.each([
    [1.0, -0.3, 21, 'normal'],
    [1.0, 0, 14, 'normal'],
    [1.0, 0.4, 21, 'conservative'],
    [0.5, 0.8, 21, 'preservation'],
    [1.0, -0.3, 7, 'preservation'],
    [1.0, null, null, 'preservation']
  ] as const)('mirrors the server: a qualified trend outranks a %s%%/wk cut target (%s%%/wk over %s days)', (target, rate, days, mode) => {
    const summary = getProgressionSummary(makeSession({
      nutritionContext: makeNutrition({
        effectiveGoal: 'lose', targetRatePercent: target, observedLossRatePercent: rate, observedWindowDays: days
      })
    }));
    expect(summary?.mode).toBe(mode);
  });

  it.each([
    [0.6, 'Your loss phase is complete, but your weigh-ins still show a loss of 0.60% a week. Weight goes up after you reach the top of the range twice.'],
    [0.2, 'Your loss phase is complete. Targets follow your recorded reps and effort.']
  ] as const)('says a finished loss phase is still losing only when it is (%s%%/wk)', (rate, reason) => {
    const summary = getProgressionSummary(makeSession({
      nutritionContext: makeNutrition({
        effectiveGoal: 'lose', phaseComplete: true, observedLossRatePercent: rate, observedWindowDays: 21
      })
    }));
    expect(summary?.reason).toBe(reason);
  });

  it('explains a loss goal whose weigh-ins show no loss', () => {
    const summary = getProgressionSummary(makeSession({
      nutritionContext: makeNutrition({
        effectiveGoal: 'lose', targetRatePercent: 1, observedLossRatePercent: -0.3, observedWindowDays: 21
      })
    }));
    expect(summary?.reason).toBe('Your weigh-ins show no weekly loss. Targets follow your recorded reps and effort.');
  });

  it('formats loss goal with conservative progression for a moderate recorded rate', () => {
    const session = makeSession({
      nutritionContext: makeNutrition({
        effectiveGoal: 'lose',
        targetRatePercent: 0.5
      })
    });
    const summary = getProgressionSummary(session);
    expect(summary?.label).toBe('Loss goal · Conservative progression');
    expect(summary?.mode).toBe('conservative');
    expect(summary?.reason).toBe('Your loss rate is 0.50% a week. Weight goes up after you reach the top of the range twice.');
  });

  it('formats loss goal with preservation progression for a higher recorded rate', () => {
    const session = makeSession({
      nutritionContext: makeNutrition({
        effectiveGoal: 'lose',
        targetRatePercent: 0.8
      })
    });
    const summary = getProgressionSummary(session);
    expect(summary?.label).toBe('Loss goal · Preservation progression');
    expect(summary?.mode).toBe('preservation');
    expect(summary?.reason).toContain('Your loss rate is 0.80% a week.');
    expect(summary?.reason).toContain('repeat each new rep once');
  });

  it('derives preservation mode from exercise progression suggestions even without nutrition context', () => {
    const exercise: SessionExercise = {
      id: 'ex-1',
      exerciseId: 'bench',
      name: 'Bench Press',
      position: 0,
      note: '',
      prescription: [],
      sets: [
        {
          id: 's-1',
          position: 0,
          weightKg: 80,
          reps: 8,
          rpe: 8,
          done: false,
          warmup: false,
          suggestion: {
            suggestedLoadKg: 80,
            suggestedReps: 8,
            reason: 'Held load',
            sourceSessionId: null,
            sourceDate: null,
            progressionMode: 'preservation',
            nutritionContextRevision: null,
            isBodyweightAdjustment: false,
            suggestedSystemLoadKg: null,
            resistanceMode: 'external'
          }
        }
      ],
      sequenceGroup: '',
      substitutions: [],
      progression: null
    };

    const session = makeSession({ exercises: [exercise] });
    const summary = getProgressionSummary(session);
    expect(summary?.label).toBe('Preservation progression');
    expect(summary?.mode).toBe('preservation');
    // One exercise's own reason belongs to its sets in Targets, not to the whole workout.
    expect(summary?.reason).not.toContain('Held load');
    expect(summary?.reason).toContain('repeat each new rep once');
  });

  it('combines nutrition goal with stored suggestion mode', () => {
    const exercise: SessionExercise = {
      id: 'ex-1',
      exerciseId: 'squat',
      name: 'Squat',
      position: 0,
      note: '',
      prescription: [],
      sets: [],
      sequenceGroup: '',
      substitutions: [],
      progression: {
        suggestedKg: 100,
        targetReps: 5,
        reason: 'Conservative advance',
        lastE1rmKg: 120,
        trendE1rmKg: 120,
        stepKg: 2.5,
        mode: 'conservative'
      }
    };

    const session = makeSession({
      exercises: [exercise],
      nutritionContext: makeNutrition({ effectiveGoal: 'lose' })
    });
    const summary = getProgressionSummary(session);
    expect(summary?.label).toBe('Loss goal · Conservative progression');
    expect(summary?.mode).toBe('conservative');
  });

  it('uses the actual exercise-level mode field returned by the API', () => {
    const exercise: SessionExercise = {
      id: 'ex-1', exerciseId: 'bench', name: 'Bench Press', position: 0, note: '',
      prescription: [], sets: [], sequenceGroup: '', substitutions: [],
      progression: {
        suggestedKg: 80, targetReps: 8, reason: 'Hold load', lastE1rmKg: null,
        trendE1rmKg: null, stepKg: 2.5, mode: 'preservation'
      }
    };
    const summary = getProgressionSummary(makeSession({ exercises: [exercise] }));
    expect(summary?.mode).toBe('preservation');
    expect(summary?.reason).toContain('repeat each new rep once');
  });

  it('gives the loss rate and what the stored mode does when both are known', () => {
    const exercise: SessionExercise = {
      id: 'ex-1', exerciseId: 'bench', name: 'Bench Press', position: 0, note: '',
      prescription: [], sets: [], sequenceGroup: '', substitutions: [],
      progression: {
        suggestedKg: 80, targetReps: 8, reason: 'Hold reps until recovery improves', lastE1rmKg: null,
        trendE1rmKg: null, stepKg: 2.5, mode: 'preservation'
      }
    };
    const summary = getProgressionSummary(makeSession({
      exercises: [exercise], nutritionContext: makeNutrition({ effectiveGoal: 'lose', targetRatePercent: 0.9 })
    }));

    expect(summary?.reason).toContain('Your loss rate is 0.90% a week.');
    expect(summary?.reason).toContain('repeat each new rep once');
  });

  it('retains a stored historical mode while labeling its Nutrition snapshot stale', () => {
    const exercise: SessionExercise = {
      id: 'ex-1', exerciseId: 'bench', name: 'Bench Press', position: 0, note: '',
      prescription: [], sets: [], sequenceGroup: '', substitutions: [],
      progression: {
        suggestedKg: 80, targetReps: 8, reason: 'Hold reps', lastE1rmKg: null,
        trendE1rmKg: null, stepKg: 2.5, mode: 'preservation'
      }
    };
    const summary = getProgressionSummary(makeSession({
      exercises: [exercise],
      nutritionContext: makeNutrition({ effectiveGoal: 'lose', targetRatePercent: 0.9, retrievedAt: '2026-03-20T10:00:00Z' })
    }));

    expect(summary?.mode).toBe('preservation');
    expect(summary?.goal).toBeNull();
    expect(summary?.nutritionStatus).toBe('stale');
    expect(summary?.reason).toMatch(/^You repeat each new rep once/);
  });

  it('does not show a stale frozen loss snapshot as preservation mode', () => {
    const session = makeSession({
      nutritionContext: makeNutrition({
        effectiveGoal: 'lose', targetRatePercent: 0.9,
        retrievedAt: '2026-03-20T10:00:00Z'
      })
    });
    const summary = getProgressionSummary(session);
    expect(summary?.mode).toBe('normal');
    expect(summary?.goal).toBeNull();
    expect(summary?.nutritionStatus).toBe('stale');
    expect(summary?.reason).toBe('Targets follow your recorded reps and effort.');
  });

  it('marks fresh cached Nutrition distinctly while using its frozen mode', () => {
    const summary = getProgressionSummary(makeSession({
      nutritionContext: makeNutrition({ effectiveGoal: 'lose', targetRatePercent: 0.4, cached: true })
    }));
    expect(summary?.nutritionStatus).toBe('cached');
    expect(summary?.mode).toBe('conservative');
  });
});
