import type { WorkoutRecoveryRecord } from './workoutRecovery';

export type RecoveryLockManager = {
  request<T>(name: string, options: { mode: 'exclusive' }, callback: () => Promise<T>): Promise<T>;
};

export function createRecoveryMutationSerializer(lockManager?: RecoveryLockManager) {
  const writes = new Map<string, Promise<void>>();
  return function serialize<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const runInThisTab = () => {
      const previous = writes.get(key) ?? Promise.resolve();
      const current = previous.catch(() => undefined).then(operation);
      writes.set(key, current.then(() => undefined, () => undefined));
      return current;
    };
    // IndexedDB transactions are atomic, but the record mutations intentionally span a read
    // followed by a write transaction. Serialize those read/modify/write sections across tabs.
    return lockManager ? lockManager.request(`workout-recovery-write:${key}`, { mode: 'exclusive' }, runInThisTab) : runInThisTab();
  };
}

function getRecoveryLockManager(): RecoveryLockManager | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as Navigator & { locks?: RecoveryLockManager }).locks;
}

const serializeRecoveryMutation = createRecoveryMutationSerializer(getRecoveryLockManager());
let pendingWrites = 0;

export function writeRecoveryMutation<T>(key: string, operation: () => Promise<T>): Promise<T> {
  pendingWrites++;
  return serializeRecoveryMutation(key, operation).finally(() => { pendingWrites--; });
}

/// Whether an edit is still on its way to this device's storage.
export const recoveryWritePending = (): boolean => pendingWrites > 0;

export function hasPendingTimingOperations(record: WorkoutRecoveryRecord): boolean {
  return record.operations.some(operation => operation.type === 'pause' || operation.type === 'resume' || operation.type === 'duration');
}

/// Whether a rest change made here is still waiting to be sent, on its own or with the set that starts it.
export function hasPendingRest(record: WorkoutRecoveryRecord): boolean {
  return record.operations.some(operation => operation.type === 'rest' || (operation.type === 'setPatch' && Boolean(operation.rest)));
}

const localLocks = new Map<string, Promise<void>>();

export async function withRecoveryLock<T>(accountId: string, sessionId: string, action: () => Promise<T>): Promise<T> {
  const name = `workout-recovery:${accountId}:${sessionId}`;
  const locks = getRecoveryLockManager();
  if (locks) return locks.request(name, { mode: 'exclusive' }, action);
  const prior = localLocks.get(name) ?? Promise.resolve();
  let unlock!: () => void;
  const current = new Promise<void>(resolve => { unlock = resolve; });
  const next = prior.then(() => current);
  localLocks.set(name, next);
  await prior;
  try { return await action(); }
  finally { unlock(); if (localLocks.get(name) === next) localLocks.delete(name); }
}

export function isStorageFailure(failure: unknown): boolean {
  return failure instanceof Error && /device|storage|quota|indexeddb|transaction/i.test(failure.message);
}
