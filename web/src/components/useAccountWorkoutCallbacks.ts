import { useMemo } from 'react';
import type { Session } from '../types';
import type { FinishOptions } from '../lib/optimisticFinish';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';

// A request may finish after account switching. Its server result remains valid for its owner,
// but must not replace the new account's workout or recovery screen.
export function useAccountWorkoutCallbacks(accountId: string, isCurrent: ((id: string) => boolean) | undefined, callbacks: {
  onSaved: (session: Session) => void;
  onFinish: (session: Session, options?: FinishOptions) => void;
  onDiscard: () => void;
  onRecoveryChange: (record: WorkoutRecoveryRecord | null) => void;
  onFinishReview?: (session: Session) => void;
  onConflict?: (record: WorkoutRecoveryRecord) => void;
}) {
  const { onSaved, onFinish, onDiscard, onRecoveryChange, onFinishReview, onConflict } = callbacks;
  return useMemo(() => ({
    onSaved: (session: Session) => { if (isCurrent?.(accountId) !== false) onSaved(session); },
    onFinish: (session: Session, options?: FinishOptions) => { if (isCurrent?.(accountId) !== false) onFinish(session, options); },
    onDiscard: () => { if (isCurrent?.(accountId) !== false) onDiscard(); },
    onRecoveryChange: (record: WorkoutRecoveryRecord | null) => { if (isCurrent?.(accountId) !== false) onRecoveryChange(record); },
    onFinishReview: (session: Session) => { if (isCurrent?.(accountId) !== false) onFinishReview?.(session); },
    onConflict: (record: WorkoutRecoveryRecord) => { if (isCurrent?.(accountId) !== false) onConflict?.(record); }
  }), [accountId, isCurrent, onSaved, onFinish, onDiscard, onRecoveryChange, onFinishReview, onConflict]);
}
