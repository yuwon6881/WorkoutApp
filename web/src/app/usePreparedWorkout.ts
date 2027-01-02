import { useEffect, useState } from 'react';
import type { Bootstrap } from '../types';
import { api } from '../lib/api';
import { nextWorkout } from '../lib/nextWorkout';
import { clearPreparedWorkout, planOutdated, readPreparedWorkout, savePreparedWorkout } from '../lib/preparedWorkout';

const PREPARE_AFTER_MS = 1200;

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
    // After Overview's own reads: the server plans the same workout for both, and the one on screen goes first.
    const timer = window.setTimeout(() => {
      void api.prepareWorkout(templateId, controller.signal).then(workout => {
        if (controller.signal.aborted) return;
        savePreparedWorkout(accountId, key, workout);
        setVersion(version => version + 1);
      }).catch(() => undefined);
    }, PREPARE_AFTER_MS);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [accountId, templateId, key, canPrepare]);

  const saved = accountId && templateId ? readPreparedWorkout(accountId, templateId) : null;
  // Keep offline start available even if connectivity drops during a refresh.
  return {
    session: saved && (!canPrepare || saved.key === key) ? saved.session : null,
    outdated: saved && planOutdated(saved.key, { gymId: data?.gym?.active.id, history: data?.resourceVersions?.history })
  };
}
