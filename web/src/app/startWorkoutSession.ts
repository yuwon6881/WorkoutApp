import type { Bootstrap, Session } from '../types';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { api } from '../lib/api';
import { startRecovery } from '../lib/workoutRecoveryAccess';
import { getRecovery } from '../lib/workoutRecoveryReads';
import { hasUnresolvedRecovery } from '../lib/workoutRecoveryComparison';
import { serverNow } from '../lib/serverClock';

type StartResult = { existing: true; recovery: WorkoutRecoveryRecord }
  | { existing: false; session: Session; recovery: WorkoutRecoveryRecord | null };

/// A null template starts an empty workout under `emptyName`; its exercises are added in the sheet.
/// Adding exercises needs a connection, so an empty start does too, and it never uses the prepared plan.
export async function startWorkoutSession(
  data: Bootstrap, templateId: string | null, prepared: Session | null, confirmed: boolean, isAccountCurrent: (id: string) => boolean,
  emptyName?: string
): Promise<StartResult | null> {
  const { account, preferences } = data;
  const prior = await getRecovery(account.id).catch(() => null);
  if (!isAccountCurrent(account.id)) return null;
  if (prior && (prior.draft.active || hasUnresolvedRecovery(prior))) return { existing: true, recovery: prior };

  const usePrepared = templateId !== null && prepared?.templateId === templateId;
  if (!usePrepared && (!confirmed || !navigator.onLine)) {
    throw new Error(templateId === null ? 'Connect to start an empty workout.' : 'Connect to load this workout before starting it.');
  }
  const session = usePrepared ? { ...prepared, startedAt: new Date(serverNow()).toISOString() }
    : templateId === null ? await api.startWorkout(null, emptyName ?? 'Workout') : await api.startWorkout(templateId);
  if (!isAccountCurrent(account.id)) return null;

  let recovery: WorkoutRecoveryRecord | null = null;
  try {
    recovery = await startRecovery({
      accountId: account.id, displayName: account.displayName, sessionId: session.id,
      draft: session, serverSession: session, preferences, activeIndex: 0,
      ...(usePrepared ? { pendingStart: true } : {})
    });
  } catch {
    if (usePrepared) throw new Error('Could not save the workout on this device. Try again or reconnect to start.');
    // An online session can still be used when device storage fails.
  }
  return isAccountCurrent(account.id) ? { existing: false, session, recovery } : null;
}
