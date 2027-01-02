import { useCallback, useRef, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { activeSlotApi } from '../lib/api/activeSlot';
import { hasSlotProgress, isSlotItemFinished, optimisticRunProgress, restartedItem, slotItemId, slotItemName, type SlotItem, type SlotMove } from '../lib/activeSlot';
import type { SlotZone } from './useWorkoutSlotDrag';

export type SlotConfirmation = {
  title: string;
  body: string;
  action: string;
  /// The item shown as leaving its place while the question is open; Cancel puts it back.
  movingId: string | null;
  run: () => Promise<unknown>;
};

/// Every way a workout enters or leaves the active slot — drag, card menu, or the finished-card
/// buttons — goes through here, so the progress confirmation is asked the same way each time.
export function useWorkoutSlotActions({ holder, onChanged, onTemplateDeleted }: {
  holder: SlotItem | null;
  onChanged: () => Promise<void>;
  onTemplateDeleted?: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<SlotConfirmation | null>(null);
  const [optimistic, setOptimistic] = useState<SlotMove | null>(null);

  const perform = useCallback(async (run: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      try {
        await run();
      } catch (failure) {
        setOptimistic(null);
        setError(failure instanceof ApiError ? failure.message : 'Could not update your workouts. Try again.');
        // A refusal usually means this page is behind what is saved, so the next try starts from that.
        await onChanged().catch(() => undefined);
        return;
      }
      // From here the change is saved: a page that cannot refresh keeps showing it, and says only that.
      await onChanged().catch(() => setError('Your change is saved, but this page could not refresh.'));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [onChanged]);

  const setActive = useCallback((item: SlotItem, active: boolean) => item.kind === 'program'
    ? api.setProgramActive(item.program.id, active, item.program.revision)
    : activeSlotApi.setTemplateActive(item.template.id, active, item.template.revision), []);

  const withActiveItem = useCallback((item: SlotItem): SlotItem => {
    if (item.kind === 'program') {
      return { kind: 'program', program: { ...item.program, active: true, progress: optimisticRunProgress(item.program) } };
    }
    return {
      kind: 'template',
      template: { ...item.template, active: true }
    };
  }, []);

  const activate = useCallback((item: SlotItem) => {
    if (busyRef.current) return;
    const run = () => setActive(item, true);
    if (holder && hasSlotProgress(holder)) {
      setConfirmation({
        title: `Replace ${slotItemName(holder)}?`,
        body: `${slotItemName(item)} becomes your active plan. The progress in ${slotItemName(holder)} will be forgotten, though finished sessions stay in your history.`,
        action: 'Replace and forget progress',
        movingId: null,
        run: async () => {
          setOptimistic({ type: 'set-active', item: withActiveItem(item) });
          await run();
        }
      });
      return;
    }
    setOptimistic({ type: 'set-active', item: withActiveItem(item) });
    void perform(run);
  }, [holder, perform, setActive, withActiveItem]);

  const moveToLibrary = useCallback((item: SlotItem) => {
    if (busyRef.current) return;
    const run = () => setActive(item, false);
    if (hasSlotProgress(item)) {
      setConfirmation({
        title: `Move ${slotItemName(item)} to the library?`,
        body: 'Its progress will be forgotten. Activating it again starts from the beginning; finished sessions stay in your history.',
        action: 'Move and forget progress',
        movingId: slotItemId(item),
        run: async () => {
          setOptimistic({ type: 'set-library', item });
          await run();
        }
      });
      return;
    }
    setOptimistic({ type: 'set-library', item });
    void perform(run);
  }, [perform, setActive]);

  const restart = useCallback((item: SlotItem) => {
    if (busyRef.current) return;
    const run = () => {
      setOptimistic({ type: 'restart', item: restartedItem(item), runId: item.kind === 'program' ? item.program.progress?.runId ?? null : null });
      return item.kind === 'program'
        ? activeSlotApi.restartProgram(item.program.id, item.program.revision)
        : activeSlotApi.restartTemplate(item.template.id, item.template.revision);
    };
    if (hasSlotProgress(item) && !isSlotItemFinished(item)) {
      setConfirmation({
        title: `Restart ${slotItemName(item)}?`,
        body: 'Your progress so far will be forgotten and the plan starts again from the beginning. Finished sessions stay in your history.',
        action: 'Restart',
        movingId: null,
        run
      });
      return;
    }
    void perform(run);
  }, [perform]);

  const remove = useCallback((item: SlotItem) => {
    if (busyRef.current) return;
    setConfirmation({
      title: `Delete ${slotItemName(item)}?`,
      body: 'This removes the plan from your library. Finished sessions stay in your history.',
      action: 'Delete',
      movingId: null,
      run: async () => {
        setOptimistic({ type: 'remove', item });
        if (item.kind === 'program') await api.deleteProgram(item.program.id);
        else {
          await api.deleteTemplate(item.template.id);
          onTemplateDeleted?.(item.template.id);
        }
      }
    });
  }, [onTemplateDeleted]);

  const drop = useCallback((item: SlotItem, _from: SlotZone, to: SlotZone) => {
    if (busyRef.current) return;
    if (to === 'active') activate(item);
    else moveToLibrary(item);
  }, [activate, moveToLibrary]);

  const confirm = useCallback(() => {
    if (busyRef.current || !confirmation) return;
    const { run } = confirmation;
    setConfirmation(null);
    void perform(run);
  }, [confirmation, perform]);

  return { busy, error, confirmation, cancel: () => { setConfirmation(null); setOptimistic(null); }, clearOptimistic: () => setOptimistic(null), confirm, activate, moveToLibrary, restart, remove, drop, optimistic };
}
