/// How every control answers a press: it sinks a hair under the pointer and springs back when let go.
/// One listener for the whole app rather than an `:active` rule per control, because a quick tap on a
/// phone lights `:active` for a single frame, and because a rule that shrinks by a percentage makes a
/// full-width button lurch while an icon barely moves. Loaded once the app is up (main.tsx).
const PRESSABLE = 'button, summary, [role=option], a.button, article[role=button]';
/** Pixels the longer side gives up in total, so a small key and a wide button sink equally far. */
const SINK = 6;
const DEEPEST = .93;
const SHALLOWEST = .988;
const DOWN_MS = 90;
const UP_MS = 420;
/** A finger that is starting to scroll moves within this time, and must not make the row flinch. */
const SCROLL_GRACE_MS = 50;
const SCROLL_SLOP = 8;
/** An under-damped spring; browsers without linear() get the closest single curve. */
const SPRING = 'linear(0,.084,.273,.495,.702,.869,.986,1.056,1.089,1.094,1.083,1.063,1.042,1.024,1.009,.999,.994,.991,.991,.993,1)';
const SPRING_FALLBACK = 'cubic-bezier(.3,1.45,.45,1)';

type Box = Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom' | 'width' | 'height'>;

export function pressScale(width: number, height: number): number {
  const side = Math.max(width, height);
  return side > 0 ? Math.min(SHALLOWEST, Math.max(DEEPEST, 1 - SINK / side)) : 1;
}

/** Whether the point would fall off the control once it has shrunk. A tap is only a tap when it ends
 *  on what it began on, so a press this near the edge keeps the control its full size. */
export function leavesWhenPressed(box: Box, x: number, y: number, scale: number): boolean {
  const across = box.width * (1 - scale) / 2 + 1;
  const down = box.height * (1 - scale) / 2 + 1;
  return x < box.left + across || x > box.right - across || y < box.top + down || y > box.bottom - down;
}

/** A button whose hit area is a pseudo-element spread over its card (the next workout's Start) would
 *  become that area's frame if it were scaled, and shrink the area to itself mid-press. */
function reachesPastItself(control: HTMLElement): boolean {
  return getComputedStyle(control).position === 'static'
    && ['::before', '::after'].some(part => getComputedStyle(control, part).position === 'absolute');
}

function pressableAt(target: EventTarget | null): HTMLElement | null {
  const control = target instanceof Element ? target.closest<HTMLElement>(PRESSABLE) : null;
  if (!control || control.matches(':disabled, [aria-disabled=true], [data-press=own]')) return null;
  return control;
}

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type Press = { control: HTMLElement; x: number; y: number; scale: number; grace?: number; down?: Animation };

export function installPressMotion(): void {
  const spring = CSS.supports('transition-timing-function', SPRING) ? SPRING : SPRING_FALLBACK;
  let press: Press | null = null;

  const sink = (current: Press) => {
    window.clearTimeout(current.grace);
    current.grace = undefined;
    current.control.dataset.pressed = '';
    if (current.scale < 1) current.down = current.control.animate([{ scale: String(current.scale) }], { duration: DOWN_MS, easing: 'ease-out', fill: 'forwards' });
  };

  const release = (tapped: boolean) => {
    const current = press;
    press = null;
    if (!current) return;
    // A tap over before the grace ran out has shown nothing yet; a scroll that began in it never should.
    if (current.grace !== undefined) {
      window.clearTimeout(current.grace);
      if (!tapped) return;
      sink(current);
    }
    const { control, down, scale } = current;
    const rise = () => {
      delete control.dataset.pressed;
      if (!down) return;
      control.animate([{ scale: String(scale) }, { scale: '1' }], { duration: UP_MS, easing: spring });
      down.cancel();
    };
    // The way down is always seen to the end, or a quick tap would show nothing but the rebound.
    if (current.down) current.down.finished.then(rise, rise);
    else window.setTimeout(rise, DOWN_MS);
  };

  document.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    release(false);
    const control = reduced() ? null : pressableAt(event.target);
    if (!control) return;
    const box = control.getBoundingClientRect();
    const wanted = pressScale(box.width, box.height);
    const still = leavesWhenPressed(box, event.clientX, event.clientY, wanted) || reachesPastItself(control);
    press = { control, x: event.clientX, y: event.clientY, scale: still ? 1 : wanted };
    if (event.pointerType === 'mouse') sink(press);
    else { const current = press; current.grace = window.setTimeout(() => sink(current), SCROLL_GRACE_MS); }
  }, { capture: true, passive: true });
  document.addEventListener('pointermove', event => {
    if (press && event.pointerType !== 'mouse' && Math.hypot(event.clientX - press.x, event.clientY - press.y) > SCROLL_SLOP) release(false);
  }, { capture: true, passive: true });
  document.addEventListener('pointerup', () => release(true), { capture: true, passive: true });
  document.addEventListener('pointercancel', () => release(false), { capture: true, passive: true });
  window.addEventListener('blur', () => release(false));
}
