/// A quick second press lands on whatever the first one opened. On a phone the dock's Start sits where
/// the preview it opens has Cancel, so pressing twice opened the preview and closed it again before it
/// was seen. A dialog therefore ignores a press on the spot that opened it until it has been up a moment.
const SAME_SPOT_PX = 32;
/** An unhurried second press comes some 320 ms after the dialog; one meant for the dialog is rarely this soon. */
const SECOND_PRESS_MS = 400;
/** A dialog this long after a press was not opened by it. */
const OPENED_BY_MS = 1500;

type Spot = { x: number; y: number; at: number };
let last: Spot | null = null;
/** When the finger went down, by the event's own time: a busy phone hears of a quick press late. */
let pressedAt = -Infinity;

/** Only touch: a mouse shows its double click, and a dialog opens away from the pointer. */
export function trackPresses(): void {
  window.addEventListener('pointerdown', event => { pressedAt = event.timeStamp; }, { capture: true, passive: true });
  window.addEventListener('click', event => {
    last = (event as PointerEvent).pointerType === 'touch' ? { x: event.clientX, y: event.clientY, at: performance.now() } : null;
  }, { capture: true, passive: true });
}

/** Called as a dialog opens; the answer says whether a click on it only repeats the opening press. */
export function openingPressRepeat(): (event: MouseEvent) => boolean {
  const openedAt = performance.now();
  const opener = last && openedAt - last.at < OPENED_BY_MS ? last : null;
  return event => opener !== null && (event as PointerEvent).pointerType === 'touch'
    && pressedAt - openedAt < SECOND_PRESS_MS
    && Math.hypot(event.clientX - opener.x, event.clientY - opener.y) < SAME_SPOT_PX;
}
