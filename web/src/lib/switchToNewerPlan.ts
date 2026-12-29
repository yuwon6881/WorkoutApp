import type { Bootstrap, Session } from '../types';
import { api } from './api';
import type { SaveQueue } from './queue';
import { restTimer } from './restTimer';
import { clearRecovery, startRecovery, withRecoveryLock, type WorkoutRecoveryRecord } from './workoutRecovery';

/// Starts the plan as it is now in place of the open workout that began from an older copy. The server swaps the two in
/// one step and refuses when a set is logged that `removeLoggedSets` does not name, so the copy here is only let go of
/// after it has agreed.
export async function switchToNewerPlan(
  data: Pick<Bootstrap, 'account' | 'preferences'>, older: Session, queue: Pick<SaveQueue, 'whenIdle'>, mutationId: string,
  removeLoggedSets: string[]
): Promise<{ session: Session; recovery: WorkoutRecoveryRecord | null }> {
  const { account, preferences } = data;
  await queue.whenIdle().catch(() => undefined);
  // Shared with the sync of the older workout, so neither can send for it in between.
  return withRecoveryLock(account.id, older.id, async () => {
    const session = await api.startWorkout(older.templateId, undefined, mutationId, { replaces: older.id, removeLoggedSets });
    restTimer.skip();
    await clearRecovery(account.id, older.id);
    const recovery = await startRecovery({
      accountId: account.id, displayName: account.displayName, sessionId: session.id,
      draft: session, serverSession: session, preferences, activeIndex: 0
    // An online session can still be used when device storage fails.
    }).catch(() => null);
    return { session, recovery };
  });
}
