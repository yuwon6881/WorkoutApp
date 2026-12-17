/// How far this device's clock is from the server's. Workout times the server stores (a rest's
/// deadline, a pause) are in server time; timers and alarms here run on the device's own clock.
/// Converting at that border keeps the phone and the watch on the same second of the same rest even
/// when their clocks disagree.
type Sample = { offsetMs: number; roundTripMs: number; atMs: number };

/// A slow answer says little: the clock could be anywhere within half its round trip.
const MAX_ROUND_TRIP_MS = 2_000;
/// Device clocks drift, so even a very good measurement is replaced in time.
const SAMPLE_LIFE_MS = 10 * 60_000;
const CLOCK_CHANGED_MS = 250;

let best: Sample | null = null;
const listeners = new Set<() => void>();

/// Takes one answer's `X-Workout-Time` ("arrived left", server milliseconds) with when the request
/// left and its answer reached this device.
export function noteServerTime(header: string | null, sentMs: number, receivedMs: number): void {
  const match = /^(\d+) (\d+)$/.exec(header ?? '');
  if (!match) return;
  const arrived = Number(match[1]);
  const left = Number(match[2]);
  const roundTripMs = receivedMs - sentMs - (left - arrived);
  if (roundTripMs < 0 || roundTripMs > MAX_ROUND_TRIP_MS) return;
  const offsetMs = Math.round(((arrived - sentMs) + (left - receivedMs)) / 2);
  if (best && roundTripMs > best.roundTripMs && Math.abs(receivedMs - best.atMs) < SAMPLE_LIFE_MS &&
    Math.abs(offsetMs - best.offsetMs) <= (roundTripMs + best.roundTripMs) / 2 + CLOCK_CHANGED_MS) return;
  const moved = best?.offsetMs !== offsetMs;
  best = { offsetMs, roundTripMs, atMs: receivedMs };
  if (moved) for (const listener of listeners) listener();
}

export const toServerTime = (deviceMs: number): number => deviceMs + (best?.offsetMs ?? 0);
export const toDeviceTime = (serverMs: number): number => serverMs - (best?.offsetMs ?? 0);
export const serverNow = (): number => toServerTime(Date.now());

export const serverClockOffset = (): number => best?.offsetMs ?? 0;
/// Hears when the measured difference changes, so a rest read before the first answer is placed again.
export function subscribeServerClock(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/// For tests: forgets every measurement.
export function resetServerClock(): void { best = null; }
