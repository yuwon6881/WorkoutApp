/// How a press on a brief message ends (components/ui/useToastPush.ts).
const TAP_PX = 8;
const PUSH_PX = 28;
/** A flick is short, so less distance is asked of it. */
const FLICK_PX = 12;
const FLICK_MS = 280;

/// A tap clears the message, and so does a push up towards the edge it came in from; anything else
/// lets it settle back.
export function clearsToast(dx: number, dy: number, ms: number): boolean {
  if (Math.hypot(dx, dy) < TAP_PX) return true;
  return dy <= -PUSH_PX || (dy <= -FLICK_PX && ms <= FLICK_MS);
}
