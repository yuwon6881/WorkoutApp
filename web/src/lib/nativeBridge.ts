// Capacitor plugin calls for the Android app. This module is only ever loaded with a dynamic
// import from lib/platform.ts after isNative() is true, so the web bundle never carries it.
import { App } from '@capacitor/app';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { LocalNotifications } from '@capacitor/local-notifications';
import { StatusBar, Style } from '@capacitor/status-bar';
import { registerPlugin, SystemBars, SystemBarsStyle, type PluginListenerHandle } from '@capacitor/core';
import type { Haptic } from './platform';
import { backStack } from './backStack';
import { APP_LINK_EVENT } from './appLinks';
import { nativeWorkoutState, type NativeWorkoutContext } from './nativeWorkoutProjection';
import type { NativeSetCard } from './notificationSetLogging';

export interface AlertCapabilities {
  exactAlarm: boolean;
  notifications: boolean;
  restChannelEnabled?: boolean;
  restSoundEnabled?: boolean;
  liveUpdates: boolean;
  /// Android 16 and later, where the workout notification can be a Live Update at all.
  liveUpdatesSupported?: boolean;
  serviceError: string | null;
}

/// The workout state the Android service shows and alerts from. It is one snapshot rather than a
/// series of commands, so a late or repeated call can only restate the latest intent.
export type NativeWorkoutState = {
  sessionId: string;
  generation: string;
  status: 'running' | 'paused' | 'idle';
  deadlineMs: number;
  pausedRemainingMs: number;
  startedAtMs: number | null;
  pausedAtMs: number | null;
  pausedSeconds: number;
  alert: boolean;
  sound: boolean;
  vibrate: boolean;
  /// The rest's whole length, for the notification's progress bar; 0 when there is no rest.
  totalMs: number;
  /// The next set, shown only in the unlocked notification; never on the lock screen or in the status-bar island.
  nextUp: string | null;
  setCard?: NativeSetCard;
  /// Origin, workout revision, and weight unit so the Android foreground service can refresh the
  /// notification when the watch logs a set while the phone WebView is suspended in the background.
  origin?: string;
  revision?: number;
  unit?: string;
};

/// A rest change made from the notification's buttons, waiting for the page to send it on.
export type NativeRestAction = {
  id?: string;
  accountId?: string;
  resultingGeneration?: string;
  sessionId: string;
  generation: string;
  kind: 'extend' | 'shorten' | 'skip';
  seconds: number;
  atMs: number;
};

export interface WorkoutPluginInterface {
  getRecoveryRecord(options: { accountId: string }): Promise<{ recordJson?: string | null }>;
  saveRecoveryRecord(options: { accountId: string; sessionId: string; recordJson: string }): Promise<void>;
  deleteRecoveryRecord(options: { accountId: string }): Promise<void>;
  getLastAccountId(): Promise<{ accountId?: string | null }>;
  setLastAccountId(options: { accountId: string | null }): Promise<void>;
  syncWorkout(options: NativeWorkoutState & { epoch: string; sequence: number }): Promise<void>;
  stopWorkout(): Promise<void>;
  getAlertCapabilities(): Promise<AlertCapabilities>;
  openSettings(options: { type: 'exact_alarm' | 'notifications' | 'rest_channel' }): Promise<void>;
  testAlert(options: { sound: boolean; vibrate: boolean }): Promise<void>;
  announceSetTimer(options: { sound: boolean; vibrate: boolean }): Promise<void>;
  setLook(options: { light: boolean }): Promise<void>;
  readRestActions(): Promise<{ actions: NativeRestAction[] }>;
  importRestActions(options: { accountId: string; sessionId: string; expectedJson: string;
    recordJson: string; importedIds: string[] }): Promise<{ committed: boolean }>;
  addListener(event: 'restAction', listener: () => void): Promise<PluginListenerHandle>;
  addListener(event: 'logSet', listener: (event: NativeLogSetTap) => void): Promise<PluginListenerHandle>;
}

export type NativeLogSetTap = { token: string; atMs: number };

export const WorkoutNative = registerPlugin<WorkoutPluginInterface>('WorkoutPlugin');

export async function nativeHaptic(kind: Haptic) {
  if (kind === 'tick') await Haptics.selectionChanged();
  else if (kind === 'detent') await Haptics.impact({ style: ImpactStyle.Light });
  else if (kind === 'log') await Haptics.impact({ style: ImpactStyle.Medium });
  else if (kind === 'success') await Haptics.notification({ type: NotificationType.Success });
  else await Haptics.notification({ type: NotificationType.Warning });
}

export async function nativeKeepAwake(on: boolean) {
  if (on) await KeepAwake.keepAwake();
  else await KeepAwake.allowSleep();
}

export async function nativeNotificationPermission(request: boolean): Promise<NotificationPermission> {
  const status = request ? await LocalNotifications.requestPermissions() : await LocalNotifications.checkPermissions();
  return status.display === 'granted' ? 'granted' : status.display === 'denied' ? 'denied' : 'default';
}

// Each page load is a new epoch; within it, a higher sequence always wins at the service.
const epoch = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now());
let sequence = 0;

export async function nativeSyncWorkout(state: NativeWorkoutState): Promise<void> {
  await WorkoutNative.syncWorkout({ ...state, epoch, sequence: ++sequence });
}

export async function nativeSyncWorkoutContext(context: NativeWorkoutContext): Promise<void> {
  const state = nativeWorkoutState(context);
  if (state) await nativeSyncWorkout(state);
  else await nativeStopWorkout();
}

export async function nativeStopWorkout(): Promise<void> {
  await WorkoutNative.stopWorkout();
}

export async function nativeGetRecovery(accountId: string): Promise<string | null> {
  const result = await WorkoutNative.getRecoveryRecord({ accountId });
  return result.recordJson ?? null;
}

export async function nativeSaveRecovery(accountId: string, sessionId: string, recordJson: string): Promise<void> {
  await WorkoutNative.saveRecoveryRecord({ accountId, sessionId, recordJson });
}

export async function nativeDeleteRecovery(accountId: string): Promise<void> {
  await WorkoutNative.deleteRecoveryRecord({ accountId });
}

export async function nativeGetLastAccountId(): Promise<string | null> {
  const result = await WorkoutNative.getLastAccountId();
  return result.accountId ?? null;
}

export async function nativeSetLastAccountId(accountId: string | null): Promise<void> {
  await WorkoutNative.setLastAccountId({ accountId });
}

export async function nativeGetAlertCapabilities(lastError: string | null = null): Promise<AlertCapabilities> {
  try {
    const capabilities = await WorkoutNative.getAlertCapabilities();
    return { ...capabilities, serviceError: capabilities.serviceError ?? lastError };
  } catch (failure) {
    return { exactAlarm: false, notifications: false, liveUpdates: false,
      serviceError: failure instanceof Error ? failure.message : 'Workout alert status is unavailable.' };
  }
}

export async function nativeOpenSettings(type: 'exact_alarm' | 'notifications' | 'rest_channel'): Promise<void> {
  await WorkoutNative.openSettings({ type });
}

/// Takes the notification's rest changes; once taken they are gone from the device store.
export async function nativeReadRestActions(): Promise<NativeRestAction[]> {
  const result = await WorkoutNative.readRestActions();
  return result.actions ?? [];
}

export async function nativeImportRestActions(options: Parameters<WorkoutPluginInterface['importRestActions']>[0]): Promise<boolean> {
  return (await WorkoutNative.importRestActions(options)).committed;
}

export async function nativeOnRestAction(listener: () => void): Promise<PluginListenerHandle> {
  return WorkoutNative.addListener('restAction', listener);
}

export async function nativeOnLogSet(listener: (event: NativeLogSetTap) => void): Promise<PluginListenerHandle> {
  return WorkoutNative.addListener('logSet', listener);
}

export async function nativeTestAlert(sound: boolean, vibrate: boolean): Promise<void> {
  await WorkoutNative.testAlert({ sound, vibrate });
}

// Android's back button walks the same history the web app keeps (lib/backStack.ts): the top
// sheet first, then earlier tabs, and at the first screen it leaves the app.
let shellInstalled = false;

export async function installNativeShell() {
  if (shellInstalled) return;
  shellInstalled = true;
  await App.addListener('resume', () => window.dispatchEvent(new Event('workout:resume')));
  // Capacitor retains the launch link until this listener attaches, so cold starts arrive here too.
  await App.addListener('appUrlOpen', ({ url }) => window.dispatchEvent(new CustomEvent(APP_LINK_EVENT, { detail: url })));
  await App.addListener('backButton', () => {
    if (backStack()?.canGoBack()) window.history.back();
    else void App.minimizeApp();
  });
}

/// The system bars take the page's theme, and Android keeps it so that the next launch starts in it.
export async function nativeStatusBar(theme: 'dark' | 'light', background: string) {
  void WorkoutNative.setLook({ light: theme === 'light' }).catch(() => undefined);
  await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light });
  await StatusBar.setBackgroundColor({ color: background });
  // Kept by Capacitor too, which otherwise gives both bars the phone's theme whenever that changes.
  await SystemBars.setStyle({ style: theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
}
