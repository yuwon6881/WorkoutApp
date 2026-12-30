import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installTapAfterGlide, scrollSpeed } from './tapAfterGlide';

// No DOM library runs these tests, so a minimal page stands in: the window only collects listeners.
type Heard = Record<string, unknown>;
const heard: Record<string, (event: Heard) => void> = {};

class FakeElement {
  sent: string[] = [];
  isConnected = true;
  scrollTop = 0;
  scrollLeft = 0;
  constructor(readonly kind: 'button' | 'text', readonly parentElement: FakeElement | null = null, readonly position = 'static', readonly disabled = false) {}
  closest(selector: string): FakeElement | null {
    if (selector === ':disabled') return this.disabled ? this : null;
    return this.kind === 'button' ? this : this.parentElement?.closest(selector) ?? null;
  }
  focus() { this.sent.push('focus'); }
  dispatchEvent(event: { type: string }) { this.sent.push(event.type); return true; }
}
class FakeEvent { constructor(readonly type: string) {} }

const page = new FakeElement('text');
const list = new FakeElement('text', page);
const row = new FakeElement('button', list);
const dock = new FakeElement('button', page, 'fixed');
const fakeDocument = { scrollingElement: page, activeElement: null, elementFromPoint: (): FakeElement | null => under };
let under: FakeElement | null = null;
const TAP = ['mousedown', 'focus', 'mouseup', 'click'];

function touch(target: FakeElement, { to = 0, held = 60, end = target }: { to?: number; held?: number; end?: FakeElement | null } = {}) {
  const at = { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 10, target };
  heard.pointerdown({ ...at, clientY: 10 });
  if (to) heard.pointermove({ ...at, clientY: 10 + to });
  vi.advanceTimersByTime(held);
  under = end;
  heard.pointerup({ ...at, clientY: 10 + to });
  heard.touchend({});
}
const swipe = () => touch(row, { to: 60 });
const settle = () => vi.advanceTimersByTime(200);

function glide(scroller: FakeElement | typeof fakeDocument, step: number) {
  for (let frame = 0; frame < 4; frame += 1) {
    (scroller instanceof FakeElement ? scroller : page).scrollTop += step;
    heard.scroll({ target: scroller });
    vi.advanceTimersByTime(16);
  }
}

beforeAll(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: (event: Heard) => void) => { heard[type] = listener; },
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms), clearTimeout: (id: number) => clearTimeout(id)
  });
  vi.stubGlobal('document', fakeDocument);
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('MouseEvent', FakeEvent);
  vi.stubGlobal('PointerEvent', FakeEvent);
  vi.stubGlobal('getComputedStyle', (element: FakeElement) => ({ position: element.position }));
  installTapAfterGlide();
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
beforeEach(() => { vi.advanceTimersByTime(10_000); row.sent = []; dock.sent = []; });

describe('a tap right after a swipe or scroll', () => {
  it('is finished, focus included, when the browser sends no click for it', () => {
    swipe();
    touch(row);
    expect(row.sent).toEqual([]);
    settle();
    expect(row.sent).toEqual(TAP);
  });

  it('is finished also when the swipe took the page it was made on away', () => {
    const at = { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 10, target: row };
    heard.pointerdown({ ...at, clientY: 10 });
    heard.pointermove({ ...at, clientX: 90, clientY: 10 });
    heard.pointerup({ ...at, clientX: 90, clientY: 10 });
    touch(row);
    settle();
    expect(row.sent).toEqual(TAP);
  });

  it('is left alone when the browser sends its click, and when no swipe came before it', () => {
    swipe();
    touch(row);
    heard.click({ isTrusted: true });
    settle();
    vi.advanceTimersByTime(10_000);
    // A thumb that trembles is not a swipe either.
    touch(row, { to: 6 });
    touch(row);
    settle();
    expect(row.sent).toEqual([]);
  });

  it('does not run twice when the click only comes later, and lets the next tap through', () => {
    swipe();
    touch(row);
    settle();
    const late = { isTrusted: true, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() };
    heard.click(late);
    expect(late.stopImmediatePropagation).toHaveBeenCalledOnce();
    touch(row);
    const next = { isTrusted: true, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() };
    heard.click(next);
    expect(next.stopImmediatePropagation).not.toHaveBeenCalled();
  });

  it('is not made of a drag, a long press, a disabled button or a control that has moved away', () => {
    swipe();
    settle();
    touch(row, { held: 600 });
    settle();
    touch(row, { end: dock });
    settle();
    const off = new FakeElement('button', list, 'static', true);
    touch(off);
    settle();
    expect([...row.sent, ...dock.sent, ...off.sent]).toEqual([]);
  });
});

describe('a touch while something still slides', () => {
  it('only stops the list it lands in, yet presses the dock that stands still over it', () => {
    swipe();
    glide(fakeDocument, 30);
    touch(row);
    settle();
    expect(row.sent).toEqual([]);
    glide(fakeDocument, 30);
    touch(dock);
    settle();
    expect(dock.sent).toEqual(TAP);
  });

  it('presses what is in the list once it has all but stopped', () => {
    swipe();
    glide(list, 1);
    touch(row);
    settle();
    expect(row.sent).toEqual(TAP);
  });

  it('reads a first movement as fast, since nothing says how far it came', () => {
    expect(scrollSpeed(undefined, 40, 0, 1000)).toBe(Infinity);
    expect(scrollSpeed({ top: 0, left: 0, at: 0, speed: 0 }, 40, 0, 1000)).toBe(Infinity);
    expect(scrollSpeed({ top: 0, left: 0, at: 1000, speed: 0 }, 32, 0, 1016)).toBe(2);
  });
});
