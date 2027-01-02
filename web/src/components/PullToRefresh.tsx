import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { prefersReducedMotion } from '../lib/motion';
import { haptic } from '../lib/platform';
import { pulled, PULL_TRIGGER_PX } from '../lib/pullToRefresh';
import { LiftLoader } from './ui/LiftLoader';
import { onGestureInterrupted } from './ui/releaseCapture';
import { shiftOf } from './ui/shiftOf';
import './PullToRefresh.css';

/** The height the loader stands in while the refresh runs; the stylesheet draws the same. */
const BAND_PX = 48;
const SLOP_PX = 8;
const SETTLE_MS = 260;

type Pull = { x: number; y: number; from: number; locked: boolean };

/// Pulling down from the very top of a page refreshes it, as it does in native apps. An installed app
/// has no browser reload gesture, and inside the Android app there is no browser at all. The gesture
/// only starts at the top of the page with no dialog open, so scrolling never triggers it.
///
/// The page follows the finger by one transform: nothing on it is laid out or drawn again on the way.
/// Only the refresh itself takes a real place above the page, once, and the page settles onto it.
export function PullToRefresh({ onRefresh, onBusy }: { onRefresh: () => Promise<unknown>; onBusy: (busy: boolean) => void }): ReactNode {
  const [stage, setStage] = useState<'away' | 'pulling' | 'refreshing'>('away');
  const band = useRef<HTMLDivElement>(null);
  const distance = useRef(0);
  const running = useRef<Animation | null>(null);
  const latest = useRef({ onRefresh, onBusy });
  latest.current = { onRefresh, onBusy };

  const page = () => band.current?.parentElement ?? null;

  /** The page slides to its place from `from` pixels below it. */
  function settle(from: number, then?: () => void) {
    const element = page();
    running.current?.cancel();
    running.current = null;
    if (element) element.style.transform = '';
    if (!element || !from || prefersReducedMotion()) { then?.(); return; }
    const glide = element.animate([{ transform: `translate3d(0, ${from}px, 0)` }, { transform: 'none' }], { duration: SETTLE_MS, easing: 'cubic-bezier(.32, .72, 0, 1)' });
    running.current = glide;
    glide.onfinish = () => { if (running.current === glide) { running.current = null; then?.(); } };
  }

  useEffect(() => {
    let pull: Pull | null = null;
    let busy = false;
    let mounted = true;

    function follow(to: number) {
      const element = page();
      const strip = band.current;
      if (!element || !strip) return;
      const ready = to >= PULL_TRIGGER_PX;
      if (ready && distance.current < PULL_TRIGGER_PX) haptic('detent');
      distance.current = to;
      element.style.transform = `translate3d(0, ${to}px, 0)`;
      // Halfway down the gap that has opened above the page.
      strip.style.translate = `0 ${(BAND_PX - to) / 2}px`;
      strip.classList.toggle('ready', ready);
      (strip.firstElementChild as HTMLElement | null)?.style.setProperty('--lift-pull', String(Math.min(1, to / PULL_TRIGGER_PX)));
    }

    /** The page goes back to its place from wherever the pull had taken it. */
    const letGo = () => {
      const held = pull?.locked;
      pull = null;
      if (!held) return;
      const from = distance.current;
      distance.current = 0;
      settle(from, () => setStage('away'));
    };
    const onStart = (event: TouchEvent) => {
      // A second finger joins a pull under way; a first one can only mean the earlier pull is over.
      if (event.touches.length > 1) return;
      letGo();
      const atTop = window.scrollY <= 0 && !document.documentElement.classList.contains('dialog-open');
      pull = atTop && !busy ? { x: event.touches[0].clientX, y: event.touches[0].clientY, from: 0, locked: false } : null;
    };
    const onMove = (event: TouchEvent) => {
      if (!pull) return;
      const down = event.touches[0].clientY - pull.y;
      if (!pull.locked) {
        const across = Math.abs(event.touches[0].clientX - pull.x);
        if (Math.max(Math.abs(down), across) < SLOP_PX) return;
        // A swipe across the page, or a scroll, is not a pull.
        if (down <= across || window.scrollY > 0) { pull = null; return; }
        pull.locked = true;
        // A page still on its way back is caught where it is.
        pull.from = Math.max(0, shiftOf(page(), 'y') ?? 0);
        running.current?.cancel();
        running.current = null;
        setStage('pulling');
      }
      follow(pull.from + pulled(down - SLOP_PX));
    };
    const onEnd = (event: TouchEvent) => {
      if (!pull?.locked || event.type !== 'touchend' || distance.current < PULL_TRIGGER_PX) { letGo(); return; }
      pull = null;
      busy = true;
      latest.current.onBusy(true);
      setStage('refreshing');
      void latest.current.onRefresh().finally(() => {
        busy = false;
        if (!mounted) return;
        latest.current.onBusy(false);
        distance.current = BAND_PX;
        setStage('pulling');
      });
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
    const stopWatching = onGestureInterrupted(letGo);
    const element = page();
    return () => {
      mounted = false;
      stopWatching();
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
      running.current?.cancel();
      if (element) element.style.transform = '';
      if (busy) latest.current.onBusy(false);
    };
  }, []);

  // The loader takes, then gives up, its place above the page in the same frame the page moves the other
  // way, so neither change is seen; what is seen is the page settling.
  const before = useRef(stage);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = stage;
    if (band.current && stage !== 'pulling') band.current.style.translate = '';
    if (stage === 'refreshing') { const from = distance.current - BAND_PX; distance.current = 0; settle(from); }
    if (stage === 'pulling' && was === 'refreshing') settle(BAND_PX, () => { distance.current = 0; setStage('away'); });
  }, [stage]);

  const refreshing = stage === 'refreshing';
  return <div ref={band} className="pull-refresh" data-stage={stage} role="status" aria-label={refreshing ? 'Refreshing' : stage === 'pulling' ? 'Pull to refresh' : undefined}>
    {stage !== 'away' && <LiftLoader size="md" pull={refreshing ? undefined : 0} />}
  </div>;
}
