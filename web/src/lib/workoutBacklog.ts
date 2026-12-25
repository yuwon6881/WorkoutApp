import type { Session } from '../types';
import { getRecoveryStorage } from './recoveryStorage';
import { validateSessionDraft } from './validation';
import type { SetPatch, WorkoutOperation, WorkoutRecoveryRecord } from './workoutRecovery';
import { writeRecoveryMutation } from './workoutRecoveryLock';

/// Set edits sent one by one keep other devices level as a lifter trains. More than this waiting
/// means the device was away for a while, and what counts is getting it all there.
const MAX_SEPARATE_EDITS = 8;

function withPatch(session: Session, setId: string, patch: SetPatch): Session {
  return { ...session, exercises: session.exercises.map(exercise => exercise.sets.some(set => set.id === setId)
    ? { ...exercise, sets: exercise.sets.map(set => set.id === setId ? { ...set, ...patch } : set) } : exercise) };
}

const restOf = (operation: WorkoutOperation) =>
  operation.type === 'rest' || operation.type === 'setPatch' ? operation.rest : undefined;

/// Folds a long queue into one full save of what it adds up to, followed by the pauses, the current
/// rest and the finish. A workout trained offline otherwise goes up as a request for every set, and
/// closing the app before the last one leaves the last sets and the finish behind. A request already
/// sent stays first and unchanged: its answer may have been lost, so only an exact retry is safe.
/// Returns null when the queue is short enough as it is.
export function foldBacklog(operations: WorkoutOperation[], serverSession: Session): WorkoutOperation[] | null {
  const firstUnsent = operations.findIndex(operation => operation.revision === null);
  if (firstUnsent < 0) return null;
  const waiting = operations.slice(firstUnsent);
  const finishing = waiting.some(operation => operation.type === 'finish');
  const edits = waiting.filter(operation => operation.type === 'setPatch' || operation.type === 'save').length;
  const long = finishing ? edits > 1 || (edits === 1 && waiting.some(restOf)) : edits > MAX_SEPARATE_EDITS;
  if (!long) return null;

  const draft = operations.reduce((session, operation) => operation.type === 'save' ? operation.draft
    : operation.type === 'setPatch' ? withPatch(session, operation.setId, operation.patch) : session, serverSession);
  if (validateSessionDraft(draft)) return null;

  // A rest that starts or is skipped replaces whatever rest came before it, and a finished workout has none.
  const currentRest = waiting.reduce((last, operation, index) =>
    ['start', 'skip'].includes(restOf(operation)?.action ?? '') ? index : last, 0);
  const kept = waiting.flatMap((operation, index): WorkoutOperation[] => {
    if (operation.type === 'save') return [];
    if (operation.type !== 'rest' && operation.type !== 'setPatch') return [operation];
    const rest = operation.rest;
    if (!rest || finishing || index < currentRest) return [];
    return [operation.type === 'rest' ? operation
      : { id: crypto.randomUUID(), type: 'rest', rest, revision: null, createdAt: operation.createdAt }];
  });
  const createdAt = waiting[waiting.length - 1].createdAt;
  return [...operations.slice(0, firstUnsent), { id: crypto.randomUUID(), type: 'save', draft, revision: null, createdAt }, ...kept];
}

/// Folds the queue held on this device. Returns the record only when it changed.
export async function foldStoredBacklog(accountId: string, sessionId: string): Promise<WorkoutRecoveryRecord | null> {
  return writeRecoveryMutation(accountId, async () => {
    const record = await getRecoveryStorage().get(accountId);
    if (!record || record.sessionId !== sessionId || record.conflict) return null;
    const operations = foldBacklog(record.operations, record.serverSession);
    if (!operations) return null;
    record.operations = operations;
    record.updatedAt = new Date().toISOString();
    await getRecoveryStorage().put(record);
    return record;
  });
}
