import { cancelAlarm, prepareAlarm, primeAlarm, releaseAlarm, restAlarm, scheduleAlarm, soundNow, testAlarmSound, warmAlarm } from './alarm';
import type { SessionRest } from '../types';
import { announceNativeSetTimer, hasNativeWorkoutStore, isNative, nativeKeepAwake, notificationPermission, syncNativeWorkout } from './platform';
import { REST_ALERTS_CHANGED_EVENT } from './restAlertDelivery';
import { recoveredRestState } from './recoveredRestState';
import type { NativeSetCard } from './notificationSetLogging';
import { hasRunningStopwatch } from './setStopwatch';
import { toDeviceTime } from './serverClock';

/// Rest uses a deadline so its display stays accurate when the browser suspends the page. The
/// local record is scoped to the signed-in account and active workout; it is never an authority
/// for training data or a promise that an alarm can run after the browser kills the PWA.
const STORAGE_PREFIX = 'workout.rest.v2';

export type RestState = {
  endsAt: number;
  totalSeconds: number;
  announced: boolean;
  generation: string;
  pausedRemainingMs: number;
};

export type RestTimerOptions = { notifications: boolean; sound: boolean; vibration: boolean; keepAwake: boolean };
/// When the workout started and how long it has been paused, for the Android workout notification.
export type WorkoutClock = { startedAtMs: number; pausedAtMs: number | null; pausedSeconds: number };
type Announcement = 'ended' | 'missed';

/// Below this, two readings of one deadline are the same rest; above it, the countdowns visibly differ.
const REALIGN_MS = 150;
/// A gap this large is not two clocks disagreeing, so this device's own rest stands.
const REALIGN_LIMIT_MS = 20_000;

/// How long the rest chime sounds, with a little to spare (alarm.ts).
const CHIME_RINGS_MS = 2500;

const idle = (): RestState => ({ endsAt: 0, totalSeconds: 0, announced: true, generation: '', pausedRemainingMs: 0 });
const defaults: RestTimerOptions = { notifications: false, sound: true, vibration: false, keepAwake: false };

export class RestTimer {
  private state: RestState = idle();
  private listeners = new Set<(state: RestState) => void>();
  private timeout: ReturnType<typeof setTimeout> | null = null;
  private wakeLock: WakeLockSentinel | null = null;
  private options: RestTimerOptions = defaults;
  private accountId: string | null = null;
  private sessionId: string | null = null;
  private storageKey: string | null = null;
  private workoutVisible = false;
  private nativeAwake = false;
  private clock: WorkoutClock | null = null;
  // Keyed by workout: the workout screen can report it before the shell scopes the timer.
  private nextUp: { sessionId: string; text: string | null } | null = null;
  private setCard: { sessionId: string; card: NativeSetCard } | null = null;
  private syncMeta: { sessionId: string; origin: string; revision: number; unit: string } | null = null;
  // The set whose tick started a rest, kept beside the state because a rest read back does not name it.
  private starter: { setId: string; generation: string } | null = null;
  // Changes made here whose save is still on its way, for the workout in scope.
  private unsaved = new Set<object>();

  get current(): RestState { return this.state; }
  get remainingMs(): number {
    return this.state.endsAt === 0 ? Math.max(0, this.state.pausedRemainingMs) : Math.max(0, this.state.endsAt - Date.now());
  }

  /// The set whose tick started the rest now running, so taking that tick back can end it. Null once a
  /// newer rest, from a later set or another device, has taken its place.
  get startedBySet(): string | null {
    return this.remainingMs > 0 && this.starter?.generation === this.state.generation ? this.starter.setId : null;
  }

  setScope(accountId: string | null, sessionId: string | null, options: RestTimerOptions = defaults, committedRest?: SessionRest | null): void {
    const changed = accountId !== this.accountId || sessionId !== this.sessionId;
    this.options = options;
    if (!changed) {
      if (committedRest !== undefined && !this.isOlder(committedRest?.generation)) { this.state = recoveredRestState(committedRest); this.emit(); }
      this.syncAlarm(); this.syncNative(); return;
    }
    this.disarm();
    void this.releaseScreen();
    releaseAlarm();
    this.accountId = accountId;
    this.sessionId = sessionId;
    this.unsaved.clear();
    this.storageKey = accountId && sessionId ? `${STORAGE_PREFIX}:${accountId}:${sessionId}` : null;
    if (accountId !== null && sessionId !== null) {
      try {
        const prefix = `${STORAGE_PREFIX}:${accountId}:`;
        const stale: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith(prefix) && key !== this.storageKey) stale.push(key);
        }
        for (const key of stale) localStorage.removeItem(key);
      } catch { /* stale records for this account are ignored */ }
    }
    this.state = committedRest !== undefined ? recoveredRestState(committedRest) : this.storageKey ? read(this.storageKey) ?? idle() : idle();
    if (this.state.endsAt > 0 && this.remainingMs === 0) this.state = { ...this.state, announced: true };
    this.emit();
    this.syncAlarm();
    this.syncNative();
  }

  setOptions(options: RestTimerOptions): void { this.options = options; this.syncAlarm(); this.syncNative(); }

  /// Takes over the rest the server holds when it is newer than this device's: a rest started or
  /// changed on the watch counts down and alerts here too. The caller skips this while this
  /// device still has its own rest change waiting to sync, so an unsent change is never replaced.
  adoptServerRest(rest: SessionRest | null | undefined): void {
    if (!rest || !this.sessionId || this.isOlder(rest.generation)) return;
    if (rest.generation && rest.generation === this.state.generation) { this.realign(rest); return; }
    if (rest.status === 'running' && rest.generation && rest.deadlineUtc) {
      const endsAt = toDeviceTime(Date.parse(rest.deadlineUtc));
      if (!Number.isFinite(endsAt) || endsAt <= Date.now()) return;
      this.write({ endsAt, totalSeconds: Math.round((rest.durationMs ?? endsAt - Date.now()) / 1000), announced: false, generation: rest.generation, pausedRemainingMs: 0 });
      this.arm();
    } else if (rest.status === 'paused' && rest.generation && (rest.pausedRemainingMs ?? 0) > 0) {
      this.disarm();
      this.write({ endsAt: 0, totalSeconds: Math.round((rest.durationMs ?? 0) / 1000), announced: false, generation: rest.generation, pausedRemainingMs: rest.pausedRemainingMs! });
    } else if (!rest.generation && this.state.generation) {
      // Every change made here has been sent, so a rest the server no longer has was skipped elsewhere. It
      // need not be one this page saw on the server: a reopened page has only its own saved countdown.
      this.skip();
    }
  }

  /// Runs the save of a rest change this device has already made. A lifter tapping +30 quickly is always
  /// ahead of the saves, so until the last one lands any other rest read back is one they have moved on
  /// from; putting it on the clock would make the next tap count from the wrong place.
  async whileSaving<T>(save: () => Promise<T>): Promise<T> {
    const change = {};
    this.unsaved.add(change);
    try { return await save(); } finally { this.unsaved.delete(change); }
  }

  private isOlder(generation: string | null | undefined): boolean {
    return this.unsaved.size > 0 && (generation ?? '') !== this.state.generation;
  }

  /// The server's deadline is the one every device counts to. This device set its own the moment the
  /// lifter tapped, so once the server has placed the same rest, small differences settle on that.
  private realign(rest: SessionRest): void {
    const endsAt = rest.status === 'running' ? toDeviceTime(Date.parse(rest.deadlineUtc ?? '')) : NaN;
    const now = Date.now();
    const gap = Math.abs(endsAt - this.state.endsAt);
    if (!Number.isFinite(endsAt) || this.state.announced || this.state.endsAt <= now || endsAt <= now ||
      gap < REALIGN_MS || gap > REALIGN_LIMIT_MS) return;
    this.write({ ...this.state, endsAt });
    this.arm();
  }

  setWorkoutClock(clock: WorkoutClock | null): void {
    const same = clock?.startedAtMs === this.clock?.startedAtMs && clock?.pausedAtMs === this.clock?.pausedAtMs &&
      clock?.pausedSeconds === this.clock?.pausedSeconds;
    this.clock = clock;
    if (!same) this.syncNative();
  }

  /// The next set, for the unlocked Android notification. It stays on the device.
  setNextUp(sessionId: string, text: string | null): void {
    if (this.nextUp?.sessionId === sessionId && this.nextUp.text === text) return;
    this.nextUp = { sessionId, text };
    if (this.sessionId === sessionId) this.syncNative();
  }

  setNotificationSetCard(sessionId: string, card: NativeSetCard | null): void {
    if (!card && this.setCard?.sessionId !== sessionId) return;
    this.setCard = card ? { sessionId, card } : null;
    if (this.sessionId === sessionId) this.syncNative();
  }

  setSyncMeta(sessionId: string, meta: { origin: string; revision: number; unit: string } | null): void {
    const next = meta ? { sessionId, ...meta } : null;
    const same = next?.sessionId === this.syncMeta?.sessionId
      && next?.origin === this.syncMeta?.origin
      && next?.revision === this.syncMeta?.revision
      && next?.unit === this.syncMeta?.unit;
    if (same) return;
    this.syncMeta = next;
    if (this.sessionId === sessionId) this.syncNative();
  }

  /// Tells the Android service this page's rest again, after notification actions it could not
  /// apply, so the notification never keeps showing a change the page did not make.
  restateNative(): void { this.syncNative(); }

  adoptCommittedRest(accountId: string, sessionId: string, state: RestState): void {
    if (accountId !== this.accountId || sessionId !== this.sessionId) return;
    this.disarm();
    this.write(state);
    this.arm();
  }

  primeSound(): boolean { return this.options.sound && primeAlarm(); }

  /// From the tap that starts or lengthens a rest. The Android service plays a rest's chime by itself, so
  /// there the page's own sound engine stays off.
  prepareSound(): void { if (this.options.sound && !hasNativeWorkoutStore()) prepareAlarm(); }
  primeRestSound(): void { if (this.options.sound && !hasNativeWorkoutStore()) primeAlarm(); }

  /** A timed set reached its target: the same chime and vibration as a rest, under the same preferences.
   *  A WebView may keep a page's sound silent without a recent tap, so in the Android app the phone makes both. */
  announceSetTimer(): void {
    if (hasNativeWorkoutStore()) { announceNativeSetTimer(this.options.sound, this.options.vibration); return; }
    if (this.options.sound) soundNow();
    if (this.options.vibration && navigator.vibrate) { try { navigator.vibrate([200, 100, 200]); } catch { /* unsupported */ } }
  }

  setWorkoutVisible(visible: boolean): void {
    this.workoutVisible = visible;
    this.syncAlarm();
  }

  attach(): () => void {
    let lastWakeAt = 0;
    const wake = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastWakeAt < 150) return;
      lastWakeAt = now;
      void this.resumed();
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    if (this.remainingMs > 0) this.arm();
    return () => { document.removeEventListener('visibilitychange', wake); window.removeEventListener('focus', wake); };
  }

  subscribe(listener: (state: RestState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  async claimBackgroundAlert(accountId: string, sessionId: string, generation: string): Promise<boolean> {
    if (this.accountId !== accountId || this.sessionId !== sessionId || !isRestAlertOwner({
      accountId: this.accountId,
      sessionId: this.sessionId,
      generation: this.state.generation,
      endsAt: this.state.endsAt,
      visible: document.visibilityState === 'visible'
    }, { sessionId, generation })) return false;
    if (!this.state.announced) await this.announce('ended');
    return true;
  }

  start(seconds: number, customGeneration?: string, setId?: string): void {
    if (seconds <= 0) { this.skip(); return; }
    this.primeRestSound();
    const generation = customGeneration || newGeneration();
    this.starter = setId ? { setId, generation } : null;
    this.write({ endsAt: Date.now() + seconds * 1000, totalSeconds: seconds, announced: false, generation, pausedRemainingMs: 0 });
    this.arm();
  }

  /// An adjusted or paused rest is still the one its set started, under the new name it is given.
  private renameRest(generation: string): string {
    if (this.starter?.generation === this.state.generation) this.starter = { ...this.starter, generation };
    return generation;
  }

  extend(seconds: number, generation = newGeneration()): void {
    if (seconds <= 0) return;
    this.primeRestSound();
    this.renameRest(generation);
    if (this.state.endsAt === 0 && this.state.pausedRemainingMs > 0) {
      const pausedRemainingMs = this.state.pausedRemainingMs + seconds * 1000;
      this.write({ ...this.state, totalSeconds: extendedRestLength(this.state.totalSeconds * 1000, pausedRemainingMs) / 1000, pausedRemainingMs, generation, announced: false });
      return;
    }
    const now = Date.now();
    const from = Math.max(now, this.state.endsAt);
    const totalSeconds = this.state.endsAt <= now ? seconds
      : extendedRestLength(this.state.totalSeconds * 1000, from + seconds * 1000 - now) / 1000;
    this.write({ endsAt: from + seconds * 1000, totalSeconds, announced: false, generation, pausedRemainingMs: 0 });
    this.arm();
  }

  /// Takes time off a running or paused rest. Cutting past the end finishes the rest quietly
  /// rather than announcing it, because the lifter chose to go early.
  shorten(seconds: number, generation = newGeneration()): void {
    if (seconds <= 0) return;
    const next = shortenedRest(this.state, seconds, Date.now());
    if (!next) { this.skip(); return; }
    this.write({ ...next, generation: this.renameRest(generation) });
    if (next.endsAt > 0) this.arm();
  }

  pause(): void {
    if (this.state.endsAt <= 0) return;
    const remaining = this.remainingMs;
    this.disarm();
    this.write({ ...this.state, endsAt: 0, pausedRemainingMs: remaining, announced: false, generation: this.renameRest(newGeneration()) });
  }

  resume(): void {
    if (this.state.pausedRemainingMs <= 0) return;
    const remaining = this.state.pausedRemainingMs;
    this.write({ ...this.state, endsAt: Date.now() + remaining, pausedRemainingMs: 0, announced: false, generation: this.renameRest(newGeneration()) });
    this.arm();
  }

  skip(): void {
    this.disarm();
    if (!hasRunningStopwatch()) restAlarm();
    this.write(idle());
  }

  private syncAlarm(): void {
    if (this.remainingMs > 0 && this.state.endsAt > 0) this.arm();
    else {
      this.disarm();
      if (this.shouldHoldScreen()) void this.holdScreen();
    }
  }

  private arm(): void {
    this.disarm();
    if (this.remainingMs <= 0 || this.state.endsAt === 0) return;
    // The Android service owns the timed chime; a pre-scheduled page chime would be a second one.
    if (this.options.sound && !hasNativeWorkoutStore()) scheduleAlarm(this.state.endsAt);
    this.timeout = setTimeout(() => { void this.announce('ended'); }, this.remainingMs);
    if (this.shouldHoldScreen()) void this.holdScreen();
  }

  private disarm(): void {
    if (this.timeout !== null) { clearTimeout(this.timeout); this.timeout = null; }
    cancelAlarm();
    if (!this.shouldHoldScreen()) void this.releaseScreen();
  }

  private shouldHoldScreen(): boolean {
    return this.options.keepAwake && this.workoutVisible && document.visibilityState === 'visible';
  }

  private async holdScreen(): Promise<void> {
    if (isNative()) {
      if (!this.shouldHoldScreen() || this.nativeAwake) return;
      this.nativeAwake = true;
      await nativeKeepAwake(true);
      return;
    }
    if (!this.shouldHoldScreen() || this.wakeLock || !('wakeLock' in navigator)) return;
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.wakeLock.addEventListener('release', () => {
        this.wakeLock = null;
        if (this.shouldHoldScreen()) void this.holdScreen();
      }, { once: true });
    } catch { this.wakeLock = null; }
  }

  private async releaseScreen(): Promise<void> {
    if (this.nativeAwake) { this.nativeAwake = false; await nativeKeepAwake(false); }
    const held = this.wakeLock;
    this.wakeLock = null;
    if (held) { try { await held.release(); } catch { /* already released by the browser */ } }
  }

  private async resumed(): Promise<void> {
    if (document.visibilityState !== 'visible') { if (this.wakeLock) await this.releaseScreen(); return; }
    if (this.shouldHoldScreen()) await this.holdScreen();
    if (this.remainingMs > 0 && this.state.endsAt > 0) { this.arm(); return; }
    if (this.state.endsAt > 0 && !this.state.announced) await this.announce('missed');
  }

  private async announce(kind: Announcement): Promise<void> {
    if (this.state.endsAt === 0 || this.state.announced) return;
    const late = Math.round((Date.now() - this.state.endsAt) / 1000);
    const state = this.state;
    this.write({ ...state, announced: true });
    if (this.shouldHoldScreen()) void this.holdScreen();
    else void this.releaseScreen();
    if (hasNativeWorkoutStore()) {
      // The Android app plays the chime and vibrates natively for every rest, with or without the
      // notification and whether this page is visible or not. A visible page used to claim the
      // rest when notifications were off and play a web-audio chime the WebView could keep silent
      // without a recent tap, which also stood the reliable native chime down.
      return;
    } else if (this.options.sound && kind === 'missed') soundNow();
    // Once the chime has rung out, unless another rest or a timed hold needs the engine.
    setTimeout(() => { if (this.remainingMs === 0 && !hasRunningStopwatch()) restAlarm(); }, CHIME_RINGS_MS);
    if (this.options.vibration && navigator.vibrate) { try { navigator.vibrate([200, 100, 200]); } catch { /* unsupported */ } }
    if (this.options.notifications) await notify({ lateSeconds: late, sessionId: this.sessionId });
  }

  /// The Android service shows the same rest from one snapshot. A rest stays "running" after its
  /// deadline until it is skipped or replaced, so the service can still alert for it while the
  /// page is hidden; the service itself treats a long-past deadline as already finished.
  private syncNative(): void {
    syncNativeWorkout({ sessionId: this.sessionId, rest: this.state, clock: this.clock, options: this.options, nextUp: this.nextUp, setCard: this.setCard, syncMeta: this.syncMeta });
  }

  private write(state: RestState): void {
    const native = state.endsAt !== this.state.endsAt || state.generation !== this.state.generation ||
      state.pausedRemainingMs !== this.state.pausedRemainingMs;
    this.state = state;
    if (native) this.syncNative();
    try {
      if (!this.storageKey || state.endsAt === 0 && state.pausedRemainingMs === 0) {
        if (this.storageKey) localStorage.removeItem(this.storageKey);
      } else localStorage.setItem(this.storageKey, JSON.stringify(state));
    } catch { /* local timer continues in this page; next launch may not recover it */ }
    this.emit();
  }

  private emit(): void { for (const listener of this.listeners) listener(this.state); }
}

function read(key: string): RestState | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RestState>;
    if (typeof parsed.endsAt !== 'number' || !Number.isFinite(parsed.endsAt)) return null;
    return {
      endsAt: parsed.endsAt,
      totalSeconds: Number(parsed.totalSeconds) || 0,
      announced: parsed.announced === true,
      generation: typeof parsed.generation === 'string' ? parsed.generation : newGeneration(),
      pausedRemainingMs: Number(parsed.pausedRemainingMs) || 0
    };
  } catch { return null; }
}

function newGeneration(): string {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
}

async function notify(message: { lateSeconds: number; sessionId: string | null }): Promise<void> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const data = message.sessionId ? { sessionId: message.sessionId, url: `/?workout=${encodeURIComponent(message.sessionId)}` } : undefined;
  const body = message.lateSeconds > 5 ? `Your rest ended ${showLate(message.lateSeconds)} ago.` : 'Your rest is over.';
  const options: NotificationOptions = {
    body, icon: '/icon-192.png', badge: '/badge-96.png', tag: `workout-rest-${message.sessionId ?? 'active'}`,
    renotify: true, requireInteraction: false, data
  } as NotificationOptions;
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) { await registration.showNotification('Rest timer', options); return; }
    new Notification('Rest timer', options);
  } catch { /* visible timer and sound remain available */ }
}

function showLate(seconds: number): string {
  return seconds < 60 ? `${seconds} seconds` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/// The length a countdown bar is drawn against after adding time: the most the rest has had left, in whole
/// seconds, as the server and the watch count it. Adding up every +30 would leave the bar short after a −30.
export function extendedRestLength(lengthMs: number | null | undefined, leftMs: number): number {
  return Math.max(lengthMs ?? 0, Math.ceil(leftMs / 1000) * 1000);
}

export function shortenedRest(state: RestState, seconds: number, now: number): RestState | null {
  if (state.endsAt === 0) {
    if (state.pausedRemainingMs <= 0) return null;
    const pausedRemainingMs = state.pausedRemainingMs - seconds * 1000;
    return pausedRemainingMs > 0 ? { ...state, pausedRemainingMs, announced: false } : null;
  }
  const endsAt = state.endsAt - seconds * 1000;
  return endsAt > now ? { ...state, endsAt, announced: false } : null;
}

export function remainingRestSeconds(state: Pick<RestState, 'endsAt' | 'pausedRemainingMs' | 'totalSeconds'>, now: number): number {
  const milliseconds = state.endsAt === 0 ? state.pausedRemainingMs : state.endsAt - now;
  const remaining = Math.max(0, Math.ceil(milliseconds / 1000));
  // A newly started timer can render before the screen's next one-second tick.
  // That older tick must not add a second to the configured rest duration.
  return state.totalSeconds > 0 ? Math.min(state.totalSeconds, remaining) : remaining;
}

export function isRestAlertOwner(
  owner: { accountId: string | null; sessionId: string | null; generation: string; endsAt: number; visible: boolean },
  alert: { sessionId: string; generation: string },
  now = Date.now()
): boolean {
  return owner.visible && Boolean(owner.accountId) && owner.sessionId === alert.sessionId &&
    owner.generation === alert.generation && owner.endsAt > 0 && owner.endsAt <= now;
}

export async function requestRestAlerts(): Promise<NotificationPermission> {
  if (isNative()) {
    const permission = await notificationPermission(true);
    window.dispatchEvent(new Event(REST_ALERTS_CHANGED_EVENT));
    return permission;
  }
  if (!('Notification' in window)) return 'denied';
  if (Notification.permission !== 'default') return Notification.permission;
  try { return await Notification.requestPermission(); } catch { return 'denied'; }
}

export { testAlarmSound, warmAlarm };
export const restTimer = new RestTimer();
