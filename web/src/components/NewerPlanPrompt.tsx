import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AppState } from '../app/useApp';
import type { Session, Unit } from '../types';
import { ApiError } from '../lib/api';
import { describePlanChanges, joinNames } from '../lib/planChange';
import { switchToNewerPlan } from '../lib/switchToNewerPlan';
import { completedSets, countSets, duration, showVolume, tickedSets } from '../lib/training';
import { Button } from './ui/Button';
import { FigureRow } from './ui/Figure';
import { InlineError } from './ui/InlineError';
import { LiftLoader } from './ui/LiftLoader';
import { Modal } from './ui/Modal';
import { useSettled } from './useSettled';

/// It opens by itself over the workout, so a tap meant for the sheet below must not answer it.
const ARRIVED_MS = 900;

/// Asked over a workout that began from the copy saved here, once the server says its plan was changed since.
/// Closing it goes on with the workout as it was started. With sets logged, switching asks once more and says what goes.
export default function NewerPlanPrompt({ app, workout, changes, onSettled }: {
  app: Pick<AppState, 'data' | 'queue' | 'isAccountCurrent' | 'recoveryStore' | 'setRecovery' | 'setActiveWorkout'>;
  workout: Session;
  changes: string[];
  onSettled: () => void;
}): ReactNode {
  // The shell is not redrawn for every logged set, so what is at stake is read here as it changes.
  const { subscribe, getSnapshot } = app.recoveryStore;
  const record = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const open = record?.sessionId === workout.id ? record.draft : workout;
  const [confirming, setConfirming] = useState(false);
  // What was agreed to stays on screen while the switch is on its way.
  const [leaving, setLeaving] = useState<Session | null>(null);
  const [refused, setRefused] = useState('');
  const [error, setError] = useState('');
  const busy = leaving !== null;
  const draft = leaving ?? open;
  const logged = tickedSets(draft.exercises).map(set => set.id);
  const shown = logged.join();
  // A set logged on the watch meanwhile changes what would be lost, so the buttons wait a moment again.
  const settled = useSettled(`${confirming}:${shown}`, ARRIVED_MS);
  // One identity for a switch, so sending it again after a lost answer finds the workout it already made.
  const attempt = useRef({ shown: '', mutationId: '' });
  const unit: Unit = app.data?.preferences.unit ?? 'kg';

  async function change() {
    if (!app.data) return;
    if (!attempt.current.mutationId || attempt.current.shown !== shown) attempt.current = { shown, mutationId: crypto.randomUUID() };
    setLeaving(draft); setError('');
    try {
      const next = await switchToNewerPlan(app.data, draft, app.queue, attempt.current.mutationId, logged);
      if (!app.isAccountCurrent(app.data.account.id)) return;
      app.setRecovery(next.recovery);
      app.setActiveWorkout(next.session);
      onSettled();
    } catch (failure) {
      if (failure instanceof ApiError && failure.conflict) setRefused(`${confirming}:${shown}`);
      setError(failure instanceof Error ? failure.message : 'Could not switch to the new plan.');
      setLeaving(null);
    }
  }

  const waiting = busy || !settled;
  const close = waiting ? () => undefined : onSettled;
  const blocked = waiting || refused === `${confirming}:${shown}`;
  const problem = error && <InlineError>{error}</InlineError>;

  if (confirming && logged.length) return <Modal title={`Lose ${countSets(logged.length)}?`} onClose={close}>
    <div className="modal-body workout-confirm-body">
      <FigureRow items={[
        { label: 'Duration', value: `${duration(draft)} min` },
        { label: completedSets(draft).length === 1 ? 'Working set' : 'Working sets', value: String(completedSets(draft).length) },
        ...(draft.volumeKg ? [{ label: 'Volume', value: showVolume(draft.volumeKg, unit) }] : [])
      ]} />
      <p>Switching removes everything you logged in this workout: {joinNames(draft.exercises.filter(item => item.sets.some(set => set.done)).map(item => item.name))}. This cannot be undone.</p>
      {problem}
    </div>
    <div className="modal-actions">
      <Button disabled={waiting} onClick={onSettled}>Keep this one</Button>
      <Button variant="destructive" disabled={blocked} onClick={() => void change()}>
        {busy && <LiftLoader size="sm" />}{busy ? 'Switching…' : 'Switch and lose sets'}
      </Button>
    </div>
  </Modal>;

  return <Modal title="Your plan was changed" onClose={close}>
    <div className="modal-body">
      <p>{draft.name} was edited on another device after this one saved its copy.</p>
      <p>{describePlanChanges(changes)}</p>
      <p className="muted">{logged.length
        ? `Keep this one and the new plan applies from next time. Switching now would remove the ${countSets(logged.length)} in this workout.`
        : 'Nothing is logged yet, so you can still switch. The workout starts again with the new plan.'}</p>
      {problem}
    </div>
    <div className="modal-actions">
      <Button variant={logged.length ? 'primary' : 'secondary'} disabled={waiting} onClick={onSettled}>Keep this one</Button>
      <Button variant={logged.length ? 'secondary' : 'primary'} disabled={blocked} onClick={() => { if (logged.length) setConfirming(true); else void change(); }}>
        {busy && <LiftLoader size="sm" />}{busy ? 'Switching…' : 'Use the new plan'}
      </Button>
    </div>
  </Modal>;
}
