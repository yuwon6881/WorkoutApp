import { useEffect, useState } from 'react';
import type { Bootstrap } from '../types';
import { confirmedPreview, nextWorkout, planName, type PreviewedWorkout } from '../lib/nextWorkout';

type Options = {
  data: Bootstrap | null;
  unconfirmed: boolean;
  offline: boolean;
  /** The plan a copy saved on this device for offline start belongs to, if any. */
  preparedTemplateId: string | null | undefined;
  /** What a waiting Start asked for can be shown now: the workout it named, or whichever is next. */
  onReady: (templateId: string | null) => void;
  notify: (message: string) => void;
};

/// The workout shown before it starts, and the wait for it. A copy saved on this device opens at once,
/// even while the server is still waking up: it can be started straight away and is registered later.
/// Only a workout with no copy here waits, in the connecting dialog, for the server to confirm the launch.
export function useWorkoutPreview({ data, unconfirmed, offline, preparedTemplateId, onReady, notify }: Options) {
  const [preview, setPreview] = useState<PreviewedWorkout | null>(null);
  const [waiting, setWaiting] = useState<{ templateId: string | null } | null>(null);
  const accountId = data?.account.id;
  const openWorkoutId = data?.activeWorkout?.id;
  // The launch read is still out: the server may answer any moment, but nothing has to wait for it.
  const waking = unconfirmed && !offline;

  useEffect(() => {
    if (preview && openWorkoutId) notify('A workout is already open. Resume it to continue.');
    setPreview(null);
  }, [accountId, openWorkoutId]);

  useEffect(() => {
    if (!waiting || !data) return;
    const wanted = waiting.templateId ?? nextWorkout(data)?.id;
    if (unconfirmed && (!wanted || preparedTemplateId !== wanted)) return;
    setWaiting(null);
    onReady(waiting.templateId);
  }, [waiting, data, unconfirmed, preparedTemplateId]);

  // The device can be behind: the workout may have been done on the watch, or the plan changed elsewhere.
  useEffect(() => {
    if (!preview?.remembered || unconfirmed || !data || data.activeWorkout) return;
    const confirmed = confirmedPreview(preview, data);
    setPreview(confirmed);
    if (!confirmed) notify('No workout is queued now. Choose one from Workouts.');
  }, [preview, unconfirmed, data]);

  /** `asNext` follows whichever workout is next; without it the one named is shown whatever comes next. */
  function open(templateId: string, asNext = false) {
    if (!data) return;
    if (waking && preparedTemplateId !== templateId) setWaiting({ templateId: asNext ? null : templateId });
    else setPreview({ id: templateId, name: planName(data, templateId), remembered: asNext && unconfirmed });
  }

  return {
    preview, open, close: () => setPreview(null), waking,
    waiting: waiting !== null, wait: () => setWaiting({ templateId: null }), stopWaiting: () => setWaiting(null)
  };
}
