import { useEffect, useState } from 'react';
import type { Bootstrap } from '../types';
import { api } from '../lib/api';
import { nextWorkout } from '../lib/nextWorkout';
import { clearPreparedWorkout, historyChanged, readPreparedWorkout, savePreparedWorkout } from '../lib/preparedWorkout';

export function usePreparedWorkout(data: Bootstrap | null, canPrepare: boolean) {
  const accountId = data?.account.id;
  const templateId = data ? nextWorkout(data)?.id : undefined;
  const key = JSON.stringify([data?.resourceVersions, data?.activeProgram?.revision, data?.gym?.active.id]);
  const [, setVersion] = useState(0);

  useEffect(() => {
    if (!accountId || !canPrepare) return;
    if (!templateId) { clearPreparedWorkout(); return; }
    const saved = readPreparedWorkout(accountId, templateId);
    if (saved?.key === key && Date.now() - saved.savedAt < 6 * 60 * 60 * 1000) return;

    const controller = new AbortController();
    // Prepare after the authenticated shell is usable. This request never gates Overview or Start.
    void api.prepareWorkout(templateId, controller.signal).then(workout => {
      if (controller.signal.aborted) return;
      savePreparedWorkout(accountId, key, workout);
      setVersion(version => version + 1);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [accountId, templateId, key, canPrepare]);

  const saved = accountId && templateId ? readPreparedWorkout(accountId, templateId) : null;
  // Keep offline start available even if connectivity drops during a refresh.
  return {
    session: saved && (!canPrepare || saved.key === key) ? saved.session : null,
    outdated: !!saved && historyChanged(saved.key, data?.resourceVersions?.history)
  };
}
