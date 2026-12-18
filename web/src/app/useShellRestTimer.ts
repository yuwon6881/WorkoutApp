import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Bootstrap, Session } from '../types';
import { ApiError, api } from '../lib/api';
import { restTimer } from '../lib/restTimer';
import { getWorkoutPushDeviceId } from '../lib/push/firebaseMessaging';
import { setHapticsEnabled } from '../lib/platform';
import { useRestAlertDelivery } from './useRestAlertDelivery';
import { restAlertCancelNeeded, restAlertPushKey, type RestAlertPushAttempt } from '../lib/restAlertDelivery';
import type { DevicePreferences, WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { serverClockOffset, subscribeServerClock, toDeviceTime, toServerTime } from '../lib/serverClock';
import { firstOpenExercise, nextUpText } from '../lib/workoutLogging';

export function shellTimerSessionId(
  data: Bootstrap | null,
  recovery: WorkoutRecoveryRecord | null,
  recoverySession: Session | null
): string | null {
  const finishPending = recovery?.operations.some(operation => operation.type === 'finish') ?? false;
  if (finishPending || (recovery?.conflict && !recovery.serverSession.active)) return null;
  return recoverySession?.id ?? data?.activeWorkout?.id ?? null;
}

/// The rest timer belongs to the shell, so minimizing the workout never stops its deadline, and
/// the server-scheduled rest alert follows it: scheduled when a rest starts on this device,
/// cancelled when it ends or moves, and answered from a visible window instead of a push.
export function useShellRestTimer({ data, recovery, recoverySession, devicePreferences, setToast }: {
  data: Bootstrap | null;
  recovery: WorkoutRecoveryRecord | null;
  recoverySession: Session | null;
  devicePreferences: DevicePreferences;
  setToast: (message: string) => void;
}) {
  // The timer belongs to the shell so minimizing the workout does not stop its deadline. The
  // saved timer is account and session scoped and the notification content stays generic.
  const timerAccountId = data?.account.id ?? recovery?.accountId ?? null;
  const timerSessionId = shellTimerSessionId(data, recovery, recoverySession);
  const restAlerts = data?.preferences.restAlerts ?? recovery?.preferences.restAlerts ?? false;
  const timerNotifications = useRestAlertDelivery(restAlerts);
  const [restState, setRestState] = useState(restTimer.current);
  const [pushWakeVersion, setPushWakeVersion] = useState(0);
  const pushDesired = useRef<{ accountId: string; sessionId: string; generation: string; deviceId: string } | null>(null);
  const pushAttempt = useRef<RestAlertPushAttempt | null>(null);
  const pushWork = useRef<Promise<void>>(Promise.resolve());
  const localRestPending = recovery?.operations.some(operation =>
    operation.type === 'rest' || (operation.type === 'setPatch' && Boolean(operation.rest))) ?? false;
  const committedRest = localRestPending ? recovery?.rest : undefined;
  useEffect(() => {
    restTimer.setScope(timerAccountId, timerSessionId, {
      notifications: timerNotifications,
      sound: devicePreferences.sound,
      vibration: devicePreferences.vibration,
      keepAwake: devicePreferences.keepAwake
    }, committedRest);
    setHapticsEnabled(devicePreferences.vibration);
    return restTimer.attach();
  }, [timerAccountId, timerSessionId, timerNotifications, devicePreferences, committedRest]);
  // The Android workout notification counts the workout's own elapsed time while training.
  const clockSession = recoverySession?.id === timerSessionId ? recoverySession
    : data?.activeWorkout?.id === timerSessionId ? data?.activeWorkout ?? null : null;
  const startedAtMs = clockSession ? toDeviceTime(Date.parse(clockSession.startedAt)) : NaN;
  const pausedAtMs = clockSession?.pausedAt ? toDeviceTime(Date.parse(clockSession.pausedAt)) : null;
  const pausedSeconds = clockSession?.pausedSeconds ?? 0;
  useEffect(() => {
    restTimer.setWorkoutClock(Number.isFinite(startedAtMs) ? { startedAtMs, pausedAtMs, pausedSeconds } : null);
  }, [startedAtMs, pausedAtMs, pausedSeconds]);
  // Keep the Android notification's next-set line and background sync metadata current even when
  // the workout sheet is minimized or unmounted (e.g. when a set is logged from the watch).
  const unit = data?.preferences.unit ?? recovery?.preferences.unit ?? 'kg';
  const shellNextUp = clockSession
    ? nextUpText(clockSession, recovery?.sessionId === clockSession.id ? recovery.activeIndex : firstOpenExercise(clockSession), unit)
    : null;
  useEffect(() => {
    if (!clockSession) return;
    restTimer.setNextUp(clockSession.id, shellNextUp);
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    if (origin) restTimer.setSyncMeta(clockSession.id, { origin, revision: clockSession.revision, unit });
  }, [clockSession?.id, clockSession?.revision, shellNextUp, unit]);
  const clockOffset = useSyncExternalStore(subscribeServerClock, serverClockOffset);
  // A rest the server holds from another device (the watch) is taken over whenever this device
  // reads the workout, unless this device still has its own rest change to send.
  const serverRest = recovery?.serverSession.id === timerSessionId ? recovery?.serverSession.rest
    : data?.activeWorkout?.id === timerSessionId ? data?.activeWorkout?.rest : undefined;
  useEffect(() => {
    if (!localRestPending) restTimer.adoptServerRest(serverRest);
  }, [serverRest, localRestPending, timerSessionId, clockOffset]);
  useEffect(() => {
    setRestState(restTimer.current);
    return restTimer.subscribe(setRestState);
  }, []);
  useEffect(() => {
    let lastWakeAt = 0;
    const retry = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastWakeAt < 250) return;
      lastWakeAt = now;
      setPushWakeVersion(version => version + 1);
    };
    window.addEventListener('online', retry);
    window.addEventListener('focus', retry);
    document.addEventListener('visibilitychange', retry);
    window.addEventListener('workout-rest-push-changed', retry);
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener('focus', retry);
      document.removeEventListener('visibilitychange', retry);
      window.removeEventListener('workout-rest-push-changed', retry);
    };
  }, []);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handleMessage = (event: MessageEvent) => {
      const query = event.data;
      const port = event.ports[0];
      if (!port || query?.type !== 'workout-rest-alert-owner-query' ||
        typeof query.sessionId !== 'string' || typeof query.generation !== 'string') return;
      void (async () => {
        const ownsTimer = document.visibilityState === 'visible' && Boolean(timerAccountId) &&
          timerSessionId === query.sessionId &&
          await restTimer.claimBackgroundAlert(timerAccountId!, query.sessionId, query.generation);
        port.postMessage({
          type: 'workout-rest-alert-owner-response',
          sessionId: query.sessionId,
          generation: query.generation,
          ownsTimer
        });
      })().catch(() => {
        port.postMessage({
          type: 'workout-rest-alert-owner-response',
          sessionId: query.sessionId,
          generation: query.generation,
          ownsTimer: false
        });
      });
    };
    navigator.serviceWorker.addEventListener('message', handleMessage);
    return () => navigator.serviceWorker.removeEventListener('message', handleMessage);
  }, [timerAccountId, timerSessionId, restState.generation]);
  useEffect(() => {
    const enqueue = (work: () => Promise<void>) => {
      const next = pushWork.current.then(work, work);
      pushWork.current = next.catch(() => undefined);
      return next;
    };
    const deviceId = getWorkoutPushDeviceId();
    const running = timerNotifications && Boolean(timerAccountId) && Boolean(timerSessionId) &&
      Boolean(deviceId) && typeof Notification !== 'undefined' && Notification.permission === 'granted' &&
      restState.endsAt > Date.now() && !restState.announced && Boolean(restState.generation) && navigator.onLine;

    if (!running || !deviceId || !timerAccountId || !timerSessionId) {
      const previous = pushDesired.current;
      const previousAttempt = pushAttempt.current;
      pushDesired.current = null;
      pushAttempt.current = null;
      if (previous && previous.accountId === timerAccountId && restAlertCancelNeeded(previous, previousAttempt)) {
        void enqueue(async () => {
          try { await api.cancelRestAlert(previous.sessionId, { deviceId: previous.deviceId, generation: previous.generation }); }
          catch { /* Expiring server-side tasks are safe if cancellation cannot reach the server. */ }
        });
      }
      return;
    }

    const next = { accountId: timerAccountId, sessionId: timerSessionId, generation: restState.generation, deviceId };
    const key = restAlertPushKey(next);
    const previous = pushDesired.current;
    if (previous && previous.accountId === next.accountId && previous.sessionId !== next.sessionId) {
      void enqueue(async () => {
        try { await api.cancelRestAlert(previous.sessionId, { deviceId: previous.deviceId, generation: previous.generation }); }
        catch { /* The old task expires shortly and cannot affect the new workout. */ }
      });
    }
    pushDesired.current = next;
    if (pushAttempt.current?.key === key && (pushAttempt.current.inFlight || pushAttempt.current.confirmed)) return;
    if (pushAttempt.current?.key !== key) pushAttempt.current = { key, inFlight: false, confirmed: false };
    pushAttempt.current = { key, inFlight: true, confirmed: false };
    void enqueue(async () => {
      try {
        if (pushDesired.current?.accountId !== next.accountId || pushDesired.current.sessionId !== next.sessionId ||
          pushDesired.current.generation !== next.generation) return;
        const status = await api.restAlertStatus(deviceId, timerSessionId);
        if (!status.configured || !status.registered) {
          // No schedule request was sent, so the server holds no alert for this rest.
          pushAttempt.current = { key, inFlight: false, confirmed: false, unscheduled: true };
          return;
        }
        if (pushDesired.current?.generation !== next.generation) return;
        const result = await api.scheduleRestAlert(timerSessionId, {
          deviceId, generation: restState.generation, deadline: new Date(toServerTime(restState.endsAt)).toISOString(),
          expectedGeneration: status.currentGeneration
        });
        const stillCurrent = pushDesired.current?.accountId === next.accountId && pushDesired.current.sessionId === next.sessionId &&
          pushDesired.current.generation === next.generation;
        if (!stillCurrent) {
          try { await api.cancelRestAlert(next.sessionId, { deviceId, generation: next.generation }); } catch { /* The task expires quickly. */ }
          return;
        }
        pushAttempt.current = { key, inFlight: false, confirmed: result.scheduled };
        if (!result.scheduled) setToast(result.message);
      } catch (failure) {
        pushAttempt.current = { key, inFlight: false, confirmed: false };
        if (failure instanceof ApiError && failure.status === 409) setToast(failure.message);
      }
    });
  }, [data?.preferences.restAlerts, pushWakeVersion, restState, timerAccountId, timerNotifications, timerSessionId]);

  return restState;
}
