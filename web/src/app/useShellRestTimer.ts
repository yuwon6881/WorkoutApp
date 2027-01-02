import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Bootstrap, Session } from '../types';
import { ApiError, api } from '../lib/api';
import { restTimer } from '../lib/restTimer';
import { getWorkoutPushDeviceId } from '../lib/push/firebaseMessaging';
import { isFirebasePushConfigured } from '../lib/push/firebaseConfig';
import { hasNativeWorkoutStore, setHapticsEnabled } from '../lib/platform';
import { useRestAlertDelivery } from './useRestAlertDelivery';
import { restAlertCancelNeeded, restAlertPushKey, type RestAlertPushAttempt } from '../lib/restAlertDelivery';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { hasPendingRest } from '../lib/workoutRecoveryLock';
import { serverClockOffset, subscribeServerClock, toDeviceTime, toServerTime } from '../lib/serverClock';
import { nextUpText } from '../lib/workoutLogging';
import { firstOpenExercise } from '../lib/workoutFocus';
import type { AppState } from './useApp';

type TimerApp = Pick<AppState, 'data' | 'recovery' | 'devicePreferences' | 'loading' | 'unconfirmed' | 'signedOut'>;

export function shellTimerSessionId(
  data: Bootstrap | null,
  recovery: WorkoutRecoveryRecord | null,
  recoverySession: Session | null
): string | null {
  const finishPending = recovery?.operations.some(operation => operation.type === 'finish') ?? false;
  if (finishPending || (recovery?.conflict && !recovery.serverSession.active)) return null;
  return recoverySession?.id ?? data?.activeWorkout?.id ?? null;
}

/// Whether it is known if a workout is open here. An app just opened has neither read the workout saved on
/// this device nor heard from the server, and "none" said then would take down the notification and the
/// rest alarm of the very workout it is about to reopen.
export function openWorkoutKnown({ data, recovery, loading, unconfirmed, signedOut }: Pick<TimerApp, 'data' | 'recovery' | 'loading' | 'unconfirmed' | 'signedOut'>): boolean {
  return signedOut || !loading || recovery !== null || (data !== null && !unconfirmed);
}

/// What the Android service needs to follow this workout on the server while the page is hidden. Nothing
/// for a workout started offline that the server has not heard of: it would answer that no such workout
/// is open, which reads as finished and would take the notification and the rest alarm away mid-workout.
export function workoutSyncMeta(recovery: WorkoutRecoveryRecord | null, session: Session, origin: string, unit: string) {
  const unregistered = recovery?.sessionId === session.id && recovery.pendingStart === true;
  return origin && !unregistered ? { origin, revision: session.revision, unit } : null;
}

/// The rest timer belongs to the shell, so minimizing the workout never stops its deadline, and
/// the server-scheduled rest alert follows it: scheduled when a rest starts on this device,
/// cancelled when it ends or moves, and answered from a visible window instead of a push.
export function useShellRestTimer({ app, recoverySession, setToast }: {
  app: TimerApp;
  recoverySession: Session | null;
  setToast: (message: string) => void;
}) {
  const { data, recovery, devicePreferences } = app;
  // Until then the timer, and Android with it, keep what they have.
  const known = openWorkoutKnown(app);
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
  /** The account and device the server has no closed-app alerts for, so each rest does not ask again. */
  const pushNotSetUp = useRef('');
  const localRestPending = recovery !== null && hasPendingRest(recovery);
  const committedRest = localRestPending ? recovery?.rest : undefined;
  useEffect(() => {
    if (!known) return;
    restTimer.setScope(timerAccountId, timerSessionId, {
      notifications: timerNotifications,
      sound: devicePreferences.sound,
      vibration: devicePreferences.vibration,
      keepAwake: devicePreferences.keepAwake
    }, committedRest);
    setHapticsEnabled(devicePreferences.vibration);
    return restTimer.attach();
  }, [known, timerAccountId, timerSessionId, timerNotifications, devicePreferences, committedRest]);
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
    restTimer.setSyncMeta(clockSession.id, workoutSyncMeta(recovery, clockSession, window.location.origin, unit));
  }, [clockSession?.id, clockSession?.revision, recovery?.pendingStart, shellNextUp, unit]);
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
    const changed = () => { pushNotSetUp.current = ''; lastWakeAt = 0; retry(); };
    window.addEventListener('online', retry);
    window.addEventListener('focus', retry);
    document.addEventListener('visibilitychange', retry);
    window.addEventListener('workout-rest-push-changed', changed);
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener('focus', retry);
      document.removeEventListener('visibilitychange', retry);
      window.removeEventListener('workout-rest-push-changed', changed);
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
    // The Android app keeps its own alarm, and a site without push has no device to tell.
    const running = !hasNativeWorkoutStore() && isFirebasePushConfigured() && pushNotSetUp.current !== `${timerAccountId}:${deviceId}` &&
      timerNotifications && Boolean(timerAccountId) && Boolean(timerSessionId) &&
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
          pushNotSetUp.current = `${next.accountId}:${deviceId}`;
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
