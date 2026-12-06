import { useEffect, useState } from 'react';
import type { Bootstrap } from '../types';
import { nextWorkout } from '../lib/nextWorkout';

type Options = {
  data: Bootstrap | null;
  unconfirmed: boolean;
  loading: boolean;
  online: boolean;
  /** The plan a copy saved on this device for offline start belongs to, if any. */
  preparedTemplateId: string | null | undefined;
  /** The server confirmed the launch: carry out the Start that was waiting. */
  onConfirmed: () => void;
  /** The launch read failed and the next workout has a saved copy: open it. */
  onSavedCopy: (workout: { id: string; name: string }) => void;
};

/// A Start tapped before the server confirms the launch waits in the connecting sheet instead of
/// holding the Overview. A saved copy opens at once only when the server cannot answer (offline, or
/// the launch read failed); while it is still answering, the confirmed plan wins.
export function useStartupWait({ data, unconfirmed, loading, online, preparedTemplateId, onConfirmed, onSavedCopy }: Options) {
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    if (!waiting || !data) return;
    if (unconfirmed) {
      if (loading) return;
      const today = nextWorkout(data);
      if (today && preparedTemplateId === today.id) {
        setWaiting(false);
        onSavedCopy(today);
      }
      return;
    }
    setWaiting(false);
    onConfirmed();
  }, [waiting, data, unconfirmed, loading, preparedTemplateId]);

  const today = data ? nextWorkout(data) : null;
  const openSavedCopy = today && preparedTemplateId === today.id
    ? () => { setWaiting(false); onSavedCopy(today); }
    : undefined;

  const mustWait = (templateId: string | undefined) =>
    unconfirmed && (!templateId || preparedTemplateId !== templateId || (loading && online));

  return { waiting, setWaiting, mustWait, openSavedCopy };
}
