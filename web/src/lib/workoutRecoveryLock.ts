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

export const writeRecoveryMutation = createRecoveryMutationSerializer(getRecoveryLockManager());

export function hasPendingTimingOperations(record: WorkoutRecoveryRecord): boolean {
  return record.operations.some(operation => operation.type === 'pause' || operation.type === 'resume' || operation.type === 'duration');
}

export function isStorageFailure(failure: unknown): boolean {
  return failure instanceof Error && /device|storage|quota|indexeddb|transaction/i.test(failure.message);
}
