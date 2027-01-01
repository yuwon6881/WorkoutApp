import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openScrolledTo, rememberedScroll, rememberScroll } from './pageScroll';

/** A window over a page of a given height, whose frames are drawn by hand. */
function screen(height: number) {
  const listeners = new Map<string, () => void>();
  let frames: (() => void)[] = [];
  const view = {
    innerHeight: 800, scrollY: 0,
    scrollTo: ({ top }: { top: number }) => { view.scrollY = Math.max(0, Math.min(top, page.scrollHeight - 800)); },
    addEventListener: (type: string, run: () => void) => { listeners.set(type, run); },
    removeEventListener: (type: string) => { listeners.delete(type); }
  };
  const page = { scrollHeight: height };
  vi.stubGlobal('window', view);
  vi.stubGlobal('document', { documentElement: page });
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => { frames.push(run); return frames.length; });
  vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
  return { view, page, touch: () => listeners.get('touchstart')?.(), listening: () => listeners.size,
    frame: () => { const due = frames; frames = []; due.forEach(run => run()); } };
}

describe('where a page opens', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['performance'] }); });
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('is where it was left, or its top when it was never left', () => {
    const { view } = screen(3000);
    view.scrollY = 1200;
    rememberScroll('/exercises');
    openScrolledTo(rememberedScroll('/muscles'));
    expect(view.scrollY).toBe(0);
    openScrolledTo(rememberedScroll('/exercises'));
    expect(view.scrollY).toBe(1200);
  });

  it('waits at the top for a page still filling, and goes there in one step', () => {
    const { view, page, frame, listening } = screen(1600);
    openScrolledTo(1200);
    expect(view.scrollY).toBe(0);
    frame();
    expect(view.scrollY).toBe(0);
    page.scrollHeight = 3000;
    frame();
    expect(view.scrollY).toBe(1200);
    expect(listening()).toBe(0);
  });

  it('leaves the page alone once the lifter has taken hold of it, or it has taken too long', () => {
    const first = screen(1600);
    openScrolledTo(1200);
    first.touch();
    first.page.scrollHeight = 3000;
    first.frame();
    expect(first.view.scrollY).toBe(0);

    const second = screen(1600);
    openScrolledTo(1200);
    vi.advanceTimersByTime(2000);
    second.frame();
    second.page.scrollHeight = 3000;
    second.frame();
    expect(second.view.scrollY).toBe(0);
    expect(second.listening()).toBe(0);
  });
});
