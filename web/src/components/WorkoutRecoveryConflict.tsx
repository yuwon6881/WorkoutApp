import { GitCompareArrows } from 'lucide-react';
import { completedSets } from '../lib/training';
import { hasPendingTimingOperations } from '../lib/workoutRecovery';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';

export function WorkoutRecoveryConflict({ recovery, online, onResolve }: {
  recovery: WorkoutRecoveryRecord;
  online: boolean;
  onResolve: (choice: 'server' | 'local') => void;
}) {
  const timingConflict = hasPendingTimingOperations(recovery);
  const localSets = completedSets(recovery.draft).length;
  const serverSets = completedSets(recovery.serverSession).length;
  // Discarded elsewhere: over without a finish, so there is no saved workout to compare with.
  if (!recovery.serverSession.active && !recovery.serverSession.finishedAt) return <CardFeedback tone="warning" icon={GitCompareArrows}
    className="workout-recovery-conflict" title="Discarded on another device"
    message={`This device still holds ${localSets} logged ${localSets === 1 ? 'set' : 'sets'}, which a discarded workout cannot take.`}
    actions={<Button variant="primary" onClick={() => onResolve('server')}>Discard it here too</Button>} />;
  const counts = <div className="recovery-conflict-compare" aria-label="Version comparison">
    <span>This device: <strong>{localSets} {localSets === 1 ? 'set' : 'sets'}</strong></span>
    <span>{recovery.serverSession.active ? 'Server' : 'History'}: <strong>{serverSets} {serverSets === 1 ? 'set' : 'sets'}</strong></span>
  </div>;
  if (!recovery.serverSession.active) return <CardFeedback tone="warning" icon={GitCompareArrows} className="workout-recovery-conflict"
    title="Already saved on another device"
    message="It is in your history. Some sets here were logged differently, and a saved workout cannot take them."
    actions={<Button variant="primary" onClick={() => onResolve('server')}>Keep the saved workout</Button>}>
    {counts}
  </CardFeedback>;
  return <CardFeedback tone="warning" icon={GitCompareArrows} className="workout-recovery-conflict" title="Changed on another device"
    message={`This workout changed on another device. Your on-device copy is preserved.${timingConflict ? ' Pause timing also changed, so the local copy cannot be safely merged.' : ''}`}
    actions={<>
      <Button variant="secondary" onClick={() => onResolve('server')}>Use server copy</Button>
      <Button variant="primary" disabled={!online || timingConflict} onClick={() => onResolve('local')}>Apply on-device copy</Button>
    </>}>
    {counts}
  </CardFeedback>;
}
