import {resetGoogleHealthState} from '../lib/googleHealthAccount';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { RecoveryStore } from '../lib/recoveryStore';
import { ApiError, api } from '../lib/api';
import { sharedReads } from '../lib/readCoordinator';
import { viewReadCache } from '../lib/viewReadCache';
import { SaveQueue } from '../lib/queue';
import type { QueueStatus } from '../lib/queue';
import type { AppResource, Bootstrap, Preferences, Session } from '../types';
import { clearLaunchSnapshot, readLaunchSnapshot, readOpenWorkoutSnapshot, saveLaunchSnapshot, saveLaunchSnapshotFromBootstrap, setAsideLaunchSnapshot } from '../lib/launchSnapshot';
import { clearPreparedWorkout } from '../lib/preparedWorkout';
import { deviceWasSignedIn, forgetSignedInDevice, markSignedInDevice } from '../lib/signedInDevice';
import { defaultDevicePreferences, loadDevicePreferences, saveDevicePreferences as persistDevicePreferences } from '../lib/workoutDevicePreferences';
import { getLastAccountId, getLastRecovery, getRecovery, setLastAccount } from '../lib/workoutRecoveryReads';
import { sameWorkoutEdits } from '../lib/workoutRecoveryComparison';
import { editStillSaving } from '../lib/savingDraft';
import { clearRecovery, setConflict, startRecovery, reconcileReopenedWorkout } from '../lib/workoutRecoveryAccess';
import type { DevicePreferences, WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import { forgetSessionDetail, setSessionDetailAccount } from '../lib/sessionDetailLoad';
import { applyCachedResources, saveCachedResource } from '../lib/resourceReadCache';
import { clearStartupReloadAttempt, reloadStartupOnce } from '../lib/startupRetry';
import { StartupStorageTimeoutError, waitForStartupStorage } from '../lib/startupWait';
import { clearRecentExerciseSetsCache } from '../components/useRecentExerciseSets';
import { resolveSessionFocus } from '../lib/workoutFocus';
import { retireCurrentPushDevice, sameRecoveryState, shellBootstrap, signInFailed } from './appHelpers';
import { useReload } from './useReload';
import { useConnection, useReconnect } from './useConnection';

// Running set stopwatches exist only once a workout has loaded their module, so clearing them
// waits for it rather than putting the stopwatch store in the entry chunk.
function clearStopwatches() { void import('../lib/setStopwatch').then(module => module.clearStopwatches()); }

export type AppState = {
  data: Bootstrap | null;
  status: QueueStatus;
  loading: boolean;
  error: string;
  /** The screen shows the device copy of the launch summary; the server has not confirmed it yet. */
  unconfirmed: boolean;
  signedOut: boolean;
  online: boolean;
  /** The server cannot be reached: no network, or nothing answers there. */
  offline: boolean;
  recovery: WorkoutRecoveryRecord | null;
  recoveryStore: RecoveryStore;
  devicePreferences: DevicePreferences;
  reload: () => Promise<void>;
  /** Asks an unreachable server again without putting the app back into its loading state. */
  reconnect: () => Promise<void>;
  /** Reads again after a change, never settling for a read that began before it. */
  reloadAfterChange: () => Promise<void>;
  ensureResources: (resources: AppResource[], throwOnError?: boolean, force?: boolean) => Promise<void>;
  resourceError: string;
  queue: SaveQueue;
  setData: (update: (current: Bootstrap) => Bootstrap) => void;
  /** Shows the preferences at once; settles when the save has reached the server or failed. */
  savePreferences: (preferences: Preferences) => Promise<void>;
  setActiveWorkout: (session: Session | null) => void;
  setRecovery: (record: WorkoutRecoveryRecord | null) => void;
  setDevicePreferences: (preferences: DevicePreferences) => Promise<void>;
  preferencePending: boolean;
  retryPreferences: () => Promise<void>;
  revertPreferences: () => void;
  isAccountCurrent: (id: string) => boolean;
  signOut: () => Promise<void>;
};

/// Server data remains authoritative. The only training record retained on this device is the
/// account-scoped active workout recovery snapshot and its durable mutation identities.
export function useApp(): AppState {
  // A cold start opens on the last launch summary saved on this device while the live read runs.
  // It stays marked as a device copy until the server confirms the account.
  const [data, setData] = useState<Bootstrap | null>(() => {
    const shell = signInFailed() ? null : readLaunchSnapshot();
    if (!shell) return null;
    setSessionDetailAccount(shell.account.id);
    return applyCachedResources(shellBootstrap(shell), false);
  });
  useSyncExternalStore(
    useCallback(listener => viewReadCache.subscribe(listener), []),
    useCallback(() => viewReadCache.getRevision(), [])
  );
  const fromDevice = useRef(data !== null);
  // Rendered twin of fromDevice: actions that act on server state wait while it is true.
  const [unconfirmed, setUnconfirmed] = useState(fromDevice.current);
  const confirmDevice = useCallback(() => { fromDevice.current = false; setUnconfirmed(false); }, []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // A failed sign-in callback already establishes the destination, even while the session
  // check is pending. Integration-consent callbacks in Settings keep their authenticated flow.
  const [signedOut, setSignedOut] = useState(signInFailed);
  const recoveryStore = useMemo(() => new RecoveryStore(), []);
  useSyncExternalStore(recoveryStore.subscribe, recoveryStore.getShellSnapshot);
  const recovery = recoveryStore.getSnapshot();
  const setRecovery = recoveryStore.set;
  const [devicePreferences, setDevicePreferencesState] = useState<DevicePreferences>(defaultDevicePreferences);
  const queue = useMemo(() => new SaveQueue(), []);
  const [status, setStatus] = useState<QueueStatus>(queue.current);
  const { online, unreachable } = useConnection(queue);
  const offline = !online || unreachable || (unconfirmed && !loading);
  const pendingPreferences = useRef<{ accountId: string; desired: Preferences; confirmed: Preferences } | null>(null);
  const [preferencePending, setPreferencePending] = useState(false);
  const lastRefreshAt = useRef(0);
  const launchTried = useRef(false);
  const currentData = useRef(data);
  currentData.current = data;
  const loadEpoch = useRef(0);
  const mutationAccount = useRef<string | null>(fromDevice.current ? data?.account.id ?? null : null);
  const isAccountCurrent = useCallback((id: string) => mutationAccount.current === id, []);
  const preferenceVersion = useRef(0);
  const devicePreferenceVersion = useRef(0);
  const workoutVersion = useRef(0);
  const resourcesInFlight = useRef(new Map<AppResource, Promise<void>>());
  const [resourceError, setResourceError] = useState('');

  useEffect(() => queue.subscribe(next => {
    setStatus(next);
    if (next.state === 'signed-out') {
      mutationAccount.current = null;
      setSessionDetailAccount(null);
      clearStopwatches(); forgetSessionDetail(); pendingPreferences.current = null; setPreferencePending(false);
      void retireCurrentPushDevice();
      void setLastAccount(null).catch(() => undefined);
      clearLaunchSnapshot(); clearPreparedWorkout(); forgetSignedInDevice(); confirmDevice(); clearRecentExerciseSetsCache();
      setRecovery(null);
      loadEpoch.current++; sharedReads.reset(); viewReadCache.reset(); resourcesInFlight.current.clear();
      setSignedOut(true);
      setData(null);
    }
  }), [queue, confirmDevice]);

  /// The rest of the app opens around a workout saved on this device, from the summary set aside when
  /// it started. Without one there is nothing to open, and the saved workout is shown on its own.
  const openAroundWorkout = useCallback((accountId: string) => {
    const shell = currentData.current ? null : readOpenWorkoutSnapshot(accountId);
    if (!shell) return;
    fromDevice.current = true; setUnconfirmed(true);
    setSessionDetailAccount(accountId);
    setData(applyCachedResources(shellBootstrap(shell), false));
  }, []);

  const load = useCallback(async (silent = false) => {
    const epoch = ++loadEpoch.current;
    // Once a first launch read has ended, asking again changes nothing on screen until it answers.
    const isSilent = silent && launchTried.current;
    const handleStartupTimeout = (message: string) => {
      if (epoch !== loadEpoch.current) return;
      loadEpoch.current++;
      if (!isSilent) setLoading(false);
      setError(message);
      queue.set('failed', message);
      reloadStartupOnce();
    };
    const preferenceAtStart = preferenceVersion.current;
    // A read that starts while a preference save is queued or in flight can carry the previous
    // preferences, so it must not replace the ones on screen.
    const preferenceSavingAtStart = queue.pending('preferences');
    const workoutAtStart = workoutVersion.current;
    resourcesInFlight.current.clear();
    if (!isSilent) setLoading(true);
    // Only the device copy of the launch summary is on screen; the account is not confirmed yet.
    const awaitingServer = () => !currentData.current || fromDevice.current;
    if (awaitingServer() && !queue.unsaved && !isSilent) queue.set('connecting');
    let validatedAccountId: string | null | undefined;
    const cachedRecovery = (awaitingServer() && deviceWasSignedIn() ? getLastRecovery() : Promise.resolve(null)).then(async local => {
      if (!local) return;
      const preferences = await loadDevicePreferences(local.accountId);
      if (epoch !== loadEpoch.current || !awaitingServer() || workoutVersion.current !== workoutAtStart
          || currentData.current && currentData.current.account.id !== local.accountId
          || validatedAccountId !== undefined && validatedAccountId !== local.accountId) return;
      setDevicePreferencesState(preferences);
      if (validatedAccountId === undefined) mutationAccount.current = local.accountId;
      setRecovery(local);
      openAroundWorkout(local.accountId);
    }).catch(() => undefined);
    try {
      const [previousAccountId, shell] = await Promise.all([
        waitForStartupStorage(getLastAccountId().catch(() => null)), api.launch()
      ]);
      if (epoch !== loadEpoch.current) return;
      validatedAccountId = shell.account.id;
      if (mutationAccount.current !== null && mutationAccount.current !== shell.account.id) queue.clear();
      mutationAccount.current = shell.account.id;
      setSessionDetailAccount(shell.account.id);
      const next = shellBootstrap(shell);
      const previous = currentData.current;
      const sameAccount = previous?.account.id === next.account.id;
      if (previousAccountId && previousAccountId !== next.account.id) setRecovery(null);
      if (sameAccount && previous) {
        if (previous.resourceVersions?.history && previous.resourceVersions.history === next.resourceVersions?.history) {
          next.history = previous.history;
          next.progress = previous.progress;
        }
        next.exercises = previous.exercises; next.programs = previous.programs; next.templates = previous.templates;
        next.loadedResources = Object.fromEntries((['catalog', 'programs', 'templates'] as const)
          .map(resource => [resource, previous.resources?.[resource] || previous.loadedResources?.[resource]]));
        for (const resource of ['catalog', 'programs', 'templates'] as const) {
          if (previous.resources?.[resource] && previous.resourceVersions?.[resource] === next.resourceVersions?.[resource]) {
            if (resource === 'catalog') next.exercises = previous.exercises;
            else if (resource === 'programs') next.programs = previous.programs;
            else next.templates = previous.templates;
            next.resources![resource] = true;
          }
        }
      }
      if (previousAccountId && previousAccountId !== next.account.id) {
        clearPreparedWorkout();
        clearRecentExerciseSetsCache();
        sharedReads.reset();
        viewReadCache.reset();
        const [{ deleteWorkoutPushToken, getWorkoutPushDeviceId }, { retireWorkoutPushAfterAccountSwitch }] = await Promise.all([
          import('../lib/push/firebaseMessaging'),
          import('../lib/push/cleanup'),
        ]);
        const deviceId = getWorkoutPushDeviceId();
        await retireWorkoutPushAfterAccountSwitch(previousAccountId, next.account.id, deviceId,
          deviceId ? () => api.unregisterRestAlertDevice(deviceId) : undefined, deleteWorkoutPushToken);
      }
      await waitForStartupStorage(cachedRecovery);
      let local: WorkoutRecoveryRecord | null = null;
      try {
        await waitForStartupStorage(setLastAccount(next.account.id));
        if (epoch !== loadEpoch.current) return;
        local = await waitForStartupStorage(getRecovery(next.account.id));
      } catch (failure) {
        if (failure instanceof StartupStorageTimeoutError) throw failure;
        /* Local recovery is optional for reading server-backed training. */
      }
      if (epoch !== loadEpoch.current) return;
      if (local?.pendingStart) {
        // Creation is replayed with the prepared session ID, including after a lost reply.
      } else if (local && next.activeWorkout?.id === local.sessionId) {
        local = await waitForStartupStorage(reconcileReopenedWorkout(local, next.activeWorkout, next.account, next.preferences));
        if (epoch !== loadEpoch.current) return;
      } else if (local && !next.activeWorkout?.active && local.operations.some(operation => operation.type === 'finish')) {
        // A prior finish may have reached the API before the browser closed. Replay its exact
        // mutation identity after the UI mounts; the server acknowledges an exact retry.
      } else if (local && next.activeWorkout && local.sessionId !== next.activeWorkout.id && local.operations.length > 0) {
        const previous = await api.getWorkout(local.sessionId).catch(() => null);
        local = await waitForStartupStorage(setConflict(next.account.id, true, previous ?? undefined)) ?? local;
        if (epoch !== loadEpoch.current) return;
      } else if (local && next.activeWorkout && local.sessionId !== next.activeWorkout.id && !sameWorkoutEdits(local.draft, local.serverSession)) {
        const previous = await api.getWorkout(local.sessionId).catch(() => null);
        local = await waitForStartupStorage(setConflict(next.account.id, true, previous ?? undefined)) ?? local;
        if (epoch !== loadEpoch.current) return;
      } else if (local && !next.activeWorkout?.active && !local.operations.some(operation => operation.type === 'finish')) {
        if (!sameWorkoutEdits(local.draft, local.serverSession) || local.operations.length > 0) {
          const previous = await api.getWorkout(local.sessionId).catch(() => null);
          local = await waitForStartupStorage(setConflict(next.account.id, true, previous ?? local.serverSession)) ?? local;
          if (epoch !== loadEpoch.current) return;
        } else {
          try { await waitForStartupStorage(clearRecovery(next.account.id, local.sessionId)); }
          catch (failure) { if (failure instanceof StartupStorageTimeoutError) throw failure; }
          if (epoch !== loadEpoch.current) return;
          local = null;
        }
      } else if (next.activeWorkout && workoutVersion.current === workoutAtStart) {
        try {
          const focus = resolveSessionFocus(next.activeWorkout);
          await waitForStartupStorage(startRecovery({
            accountId: next.account.id, displayName: next.account.displayName, sessionId: next.activeWorkout.id,
            draft: next.activeWorkout, serverSession: next.activeWorkout, preferences: next.preferences, ...focus
          }));
          if (epoch !== loadEpoch.current) return;
          local = await waitForStartupStorage(getRecovery(next.account.id));
        } catch (failure) {
          if (failure instanceof StartupStorageTimeoutError) throw failure;
          local = null; /* Storage failure must not block online training. */
        }
      }
      const devicePreferences = await waitForStartupStorage(loadDevicePreferences(next.account.id));
      if (epoch !== loadEpoch.current) return;
      if (workoutVersion.current === workoutAtStart && !sameRecoveryState(local, recoveryStore.getSnapshot())) setRecovery(local);
      setDevicePreferencesState(prev => JSON.stringify(prev) === JSON.stringify(devicePreferences) ? prev : devicePreferences);
      const current = currentData.current;
      if (current?.account.id === next.account.id) {
        if (preferenceVersion.current !== preferenceAtStart || preferenceSavingAtStart || pendingPreferences.current?.accountId === next.account.id) next.preferences = current.preferences;
        if (workoutVersion.current !== workoutAtStart) next.activeWorkout = current.activeWorkout;
      }
      lastRefreshAt.current = Date.now();
      if (currentData.current?.account.id !== next.account.id) {
        if (previousAccountId && previousAccountId !== next.account.id) clearStopwatches();
        forgetSessionDetail(); pendingPreferences.current = null; setPreferencePending(false);
        queue.clear(); resetGoogleHealthState();
      }
      confirmDevice();
      setData(applyCachedResources(next, true)); setResourceError(''); setError(''); setSignedOut(false);
      if (!sameAccount) {
        void viewReadCache.hydrate(next.account.id).then(() => {
          setData(current => current?.account.id === next.account.id ? applyCachedResources(current, !fromDevice.current) : current);
        });
      }
      if (!local?.pendingStart && (workoutVersion.current === workoutAtStart || (!shell.activeWorkout && !currentData.current?.activeWorkout))) saveLaunchSnapshot(shell);
      markSignedInDevice();
      if (!queue.unsaved) queue.clear();
      clearStartupReloadAttempt();
    } catch (failure) {
      if (epoch !== loadEpoch.current) return;
      if (failure instanceof StartupStorageTimeoutError) {
        handleStartupTimeout(failure.message);
        return;
      }
      const problem = failure instanceof ApiError ? failure : new ApiError('Could not load your training.', -1);
      if (problem.signedOut) mutationAccount.current = null;
      if (problem.signedOut) { setSessionDetailAccount(null); clearLaunchSnapshot(); clearPreparedWorkout(); clearRecentExerciseSetsCache(); forgetSignedInDevice(); confirmDevice(); viewReadCache.reset(); clearStopwatches(); forgetSessionDetail(); pendingPreferences.current = null; setPreferencePending(false); validatedAccountId = null; resetGoogleHealthState(); await setLastAccount(null).catch(() => undefined); setRecovery(null); setSignedOut(true); setData(null); setError(''); queue.clear(); queue.set('signed-out'); }
      else {
        setError(problem.message);
        if ((problem.offline || awaitingServer()) && deviceWasSignedIn()) {
          try {
            const local = await waitForStartupStorage(getLastRecovery());
            if (epoch !== loadEpoch.current || workoutVersion.current !== workoutAtStart ||
              (local && currentData.current && local.accountId !== currentData.current.account.id)) return;
            if (!sameRecoveryState(local, recoveryStore.getSnapshot())) setRecovery(local);
            if (local) { mutationAccount.current = local.accountId; openAroundWorkout(local.accountId); }
            if (local) setDevicePreferencesState(await waitForStartupStorage(loadDevicePreferences(local.accountId)));
          } catch (localFailure) {
            if (localFailure instanceof StartupStorageTimeoutError) {
              handleStartupTimeout(localFailure.message);
              return;
            }
            if (workoutVersion.current === workoutAtStart) setRecovery(null);
          }
        }
        // What is still being saved reports for itself, and a refresh nobody asked for fails quietly.
        if (!queue.unsaved && (problem.offline || awaitingServer())) queue.set('offline', problem.message);
        else if (!queue.unsaved && !isSilent) queue.set('failed', problem.message);
      }
    } finally {
      if (epoch === loadEpoch.current) launchTried.current = true;
      if (epoch === loadEpoch.current && !isSilent) setLoading(false);
    }
  }, [queue, confirmDevice, recoveryStore, openAroundWorkout]);

  const { reload, reloadAfterChange } = useReload(load);
  const reconnect = useReconnect({ online, waiting: !signedOut && !loading && (offline || !data), queue, reload,
    reopening: () => fromDevice.current || recoveryStore.getSnapshot()?.pendingStart !== undefined });

  const ensureResources = useCallback(async (requested: AppResource[], throwOnError = false, force = false) => {
    const accountId = currentData.current?.account.id;
    const epoch = loadEpoch.current;
    if (!accountId) return;
    setResourceError('');
    try {
      await Promise.all(requested.map(resource => {
        if (!force && currentData.current?.resources?.[resource]) return;
        const existing = resourcesInFlight.current.get(resource);
        if (existing) return existing;
        // The version known at the read's start: a launch landing meanwhile may name a newer one.
        const version = currentData.current?.resourceVersions?.[resource];
        const flight = (async () => {
          const value = resource === 'catalog' ? await api.exercises()
            : resource === 'programs' ? await api.programs() : await api.templates();
          if (epoch !== loadEpoch.current || currentData.current?.account.id !== accountId) return;
          saveCachedResource(accountId, resource, version, value as never);
          setData(current => current?.account.id === accountId ? { ...current,
            [resource === 'catalog' ? 'exercises' : resource]: value,
            resources: { ...current.resources, [resource]: true },
            loadedResources: { ...current.loadedResources, [resource]: true } } : current);
        })().finally(() => { if (resourcesInFlight.current.get(resource) === flight) resourcesInFlight.current.delete(resource); });
        resourcesInFlight.current.set(resource, flight);
        return flight;
      }));
    } catch (failure) {
      // A view with no connection says so itself (App.tsx).
      if (epoch === loadEpoch.current && !(failure instanceof ApiError && failure.offline)) setResourceError(failure instanceof Error ? failure.message : 'This view could not be loaded.');
      if (throwOnError) throw failure;
    }
  }, []);

  useEffect(() => {
    const accountId = data?.account.id;
    if (!accountId) return;
    setSessionDetailAccount(accountId);
    void viewReadCache.hydrate(accountId).then(() => {
      setData(current => current?.account.id === accountId ? applyCachedResources(current, !fromDevice.current) : current);
    });
  }, [data?.account.id]);

  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.visibilityState === 'visible' && navigator.onLine && currentData.current
          && !queue.unsaved && Date.now() - lastRefreshAt.current >= 30_000) void reload(true);
      }, 250);
    };
    window.addEventListener('online', schedule);
    window.addEventListener('workout:resume', schedule);
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', schedule);
      window.removeEventListener('workout:resume', schedule);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [queue, reload]);

  // Asked only when leaving would lose something. Workout edits waiting to sync are already on this device.
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => { if (queue.losesOnLeave || editStillSaving()) event.preventDefault(); };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [queue]);

  const patch = useCallback((update: (current: Bootstrap) => Bootstrap) =>
    setData(current => current ? update(current) : current), []);

  const savePreferences = useCallback((preferences: Preferences) => {
    const current = currentData.current;
    if (!current) return Promise.reject(new Error('Sign in before saving preferences.'));
    const previous = pendingPreferences.current?.accountId === current.account.id ? pendingPreferences.current.confirmed : current.preferences;
    pendingPreferences.current = { accountId: current.account.id, desired: preferences, confirmed: previous };
    setPreferencePending(true);
    preferenceVersion.current++;
    patch(current => ({ ...current, preferences }));
    const version = preferenceVersion.current;
    const accountId = currentData.current?.account.id;
    let acknowledged = false;
    queue.push('preferences', async () => {
      if (mutationAccount.current !== accountId) return;
      const saved = await api.preferences(preferences);
      acknowledged = true;
      if (mutationAccount.current !== accountId || currentData.current?.account.id !== accountId) return;
      const pending = pendingPreferences.current;
      if (pending && pending.accountId === accountId) pending.confirmed = saved;
      if (preferenceVersion.current === version) {
        pendingPreferences.current = null; setPreferencePending(false);
        patch(current => ({ ...current, preferences: saved }));
      }
    });
    return queue.whenIdle().catch(failure => { if (!acknowledged) throw failure; });
  }, [patch, queue]);

  const retryPreferences = useCallback(async () => {
    const pending = pendingPreferences.current;
    if (pending && pending.accountId === currentData.current?.account.id) await savePreferences(pending.desired);
  }, [savePreferences]);
  const revertPreferences = useCallback(() => {
    const pending = pendingPreferences.current;
    if (!pending || queue.pending('preferences')) return;
    preferenceVersion.current++;
    if (pending.accountId === currentData.current?.account.id) patch(current => ({ ...current, preferences: pending.confirmed }));
    pendingPreferences.current = null; setPreferencePending(false); queue.dismissFailure('preferences');
  }, [patch, queue]);

  const setActiveWorkout = useCallback((session: Session | null) => {
    workoutVersion.current++;
    if (session?.active) setAsideLaunchSnapshot();
    else {
      // A finished workout is the newest "last time" of everything in it, and restoring the launch
      // snapshot immediately prevents the next cold start from waiting on a skeleton if the app closes
      // before the follow-up launch read completes.
      clearRecentExerciseSetsCache();
      const current = currentData.current;
      if (current) saveLaunchSnapshotFromBootstrap({ ...current, activeWorkout: null });
    }
    patch(current => ({ ...current, activeWorkout: session?.active ? session : null }));
  }, [patch]);

  const updateRecovery = useCallback((record: WorkoutRecoveryRecord | null) => {
    workoutVersion.current++;
    if (record) setAsideLaunchSnapshot();
    setRecovery(record);
  }, []);

  const setDevicePreferences = useCallback(async (preferences: DevicePreferences) => {
    const version = ++devicePreferenceVersion.current;
    setDevicePreferencesState(preferences);
    const accountId = data?.account.id ?? recovery?.accountId;
    if (accountId) {
      try { await persistDevicePreferences(accountId, preferences); }
      catch (failure) {
        if (version === devicePreferenceVersion.current && currentData.current?.account.id === accountId)
          setDevicePreferencesState(devicePreferences);
        throw failure;
      }
    }
  }, [data?.account.id, recovery?.accountId, devicePreferences]);

  const signOut = useCallback(async () => {
    loadEpoch.current++; sharedReads.reset(); viewReadCache.reset(); resourcesInFlight.current.clear();
    await retireCurrentPushDevice();
    await api.logout();
    mutationAccount.current = null;
    setSessionDetailAccount(null);
    clearStopwatches(); forgetSessionDetail(); pendingPreferences.current = null; setPreferencePending(false);
    resetGoogleHealthState(); await setLastAccount(null).catch(() => undefined); queue.clear();
    clearLaunchSnapshot(); clearPreparedWorkout(); clearRecentExerciseSetsCache(); forgetSignedInDevice(); confirmDevice();
    setData(null); setRecovery(null); setSignedOut(true);
  }, [queue, confirmDevice]);

  return { data, status, loading, error, unconfirmed, signedOut, online, offline, recovery, recoveryStore, devicePreferences, reload, reconnect, reloadAfterChange, ensureResources, resourceError, queue, setData: patch, savePreferences, setActiveWorkout, setRecovery: updateRecovery, setDevicePreferences, signOut, preferencePending, retryPreferences, revertPreferences, isAccountCurrent };
}
