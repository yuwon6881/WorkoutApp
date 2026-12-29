import { useCallback, useEffect, useState } from 'react';
import type { Session } from '../types';
import { isFinished, planChangeNotice, type PlanChange } from '../lib/planChange';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';

/// The one question about a workout started from an older saved copy: go on with it, or switch to the plan as it is
/// now. It ends with the workout.
export function useNewerPlan(recovery: WorkoutRecoveryRecord | null, notify: (message: string) => void) {
  const [asked, setAsked] = useState<Session | null>(null);
  const question = asked && recovery?.sessionId === asked.id && !isFinished(recovery) ? asked : null;
  useEffect(() => { if (asked && !question) setAsked(null); }, [asked, question]);

  const heard = useCallback((change: PlanChange, saved: Session) => {
    if (change === 'ask') setAsked(saved);
    else notify(planChangeNotice[change]);
  }, [notify]);
  const settle = useCallback(() => setAsked(null), []);
  return { question, heard, settle };
}
