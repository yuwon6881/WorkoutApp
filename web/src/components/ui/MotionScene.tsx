import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { windowTier } from '../../lib/breakpoints';
import { endSkeletonHandoff } from '../../lib/skeletonHandoff';
import { slideIn } from './pageMotion';
import { motionTiming, useReducedMotion } from './Motion';

type NavigationInput = 'keyboard' | 'pointer';
let lastNavigationInput: NavigationInput = 'pointer';
let modalityReset: number | undefined;

function useNavigationInput() {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const mark = (origin: NavigationInput) => {
      lastNavigationInput = origin;
      if (modalityReset !== undefined) window.clearTimeout(modalityReset);
      modalityReset = window.setTimeout(() => {
        lastNavigationInput = 'pointer';
        modalityReset = undefined;
      }, 0);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Tab' ||
        event.key === 'Enter' ||
        event.key === ' ' ||
        event.key.startsWith('Arrow') ||
        event.key === 'Home' ||
        event.key === 'End'
      ) {
        mark('keyboard');
      }
    };

    const onPointerDown = () => mark('pointer');

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);
}

type Leaving = { key: string; page: ReactNode; top: number; left: number; width: number };

/// The page being left, held where it is seen while it fades. One with a dialog open would take that
/// dialog along, and a page that had not loaded yet has nothing worth a goodbye.
function leavingPage(scene: HTMLElement | null, key: string, page: ReactNode): Leaving | null {
  if (!scene || document.hidden || scene.querySelector('dialog[open], .skeleton')) return null;
  // The box around the pages, which stays put while the page inside it may still be sliding.
  const { top, left, width } = scene.parentElement!.getBoundingClientRect();
  return { key, page, top, left, width };
}

/// The page under the tabs. Another one comes in from the side its place in the navigation is on, over
/// which the page it replaces fades away. That page is the real one, kept a moment longer under the same
/// key, so nothing is copied or drawn twice, and a tap straight back finds it as it was. What opens is
/// there in full from the first frame: fading it in made ready content look as if it was still loading.
export function MotionScene({ sceneKey, place, children }: {
  sceneKey: string;
  /** Where the page stands in the navigation. */
  place: number;
  children: ReactNode;
}) {
  const scene = useRef<HTMLDivElement>(null);
  const leavingScene = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const drawn = useRef(children);
  const [shown, setShown] = useState<{ key: string; place: number; step: number; leaving: Leaving | null }>(
    { key: sceneKey, place, step: 0, leaving: null });
  if (shown.key !== sceneKey) setShown({
    key: sceneKey, place, step: Math.sign(place - shown.place) || 1,
    leaving: reduced ? null : leavingPage(scene.current, shown.key, drawn.current)
  });
  const { step, leaving } = shown;

  useNavigationInput();
  useLayoutEffect(() => { drawn.current = children; });

  useLayoutEffect(() => {
    const node = leavingScene.current;
    if (!leaving || !node) return;
    const timing = motionTiming('--motion-control', 140);
    const fade = node.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, easing: 'ease-out' });
    // By the clock rather than the animation, which never ends in a page that is not on screen.
    const gone = window.setTimeout(() => setShown(now => now.leaving === leaving ? { ...now, leaving: null } : now), timing.duration);
    return () => { fade.cancel(); window.clearTimeout(gone); };
  }, [leaving]);

  useLayoutEffect(() => {
    const node = scene.current;
    // The first page has nothing to come from.
    if (!node || step === 0) return;
    endSkeletonHandoff();

    const heading = node.querySelector<HTMLElement>('[data-page-heading]');
    let clearOrigin: () => void = () => {};

    if (heading) {
      const origin = lastNavigationInput === 'keyboard' ? 'keyboard' : 'programmatic';
      heading.dataset.focusOrigin = origin;
      clearOrigin = () => {
        if (heading.dataset.focusOrigin === origin) delete heading.dataset.focusOrigin;
      };
      heading.addEventListener('blur', clearOrigin, { once: true });
      heading.focus({ preventScroll: true });
    }

    // The phone's navigation is a row and every wider window's is a column.
    const stop = reduced ? undefined : slideIn(node, step, windowTier() !== 'compact');

    return () => {
      clearOrigin();
      heading?.removeEventListener('blur', clearOrigin);
      stop?.();
    };
  }, [sceneKey]);

  return <div className="motion-scenes">
    {leaving && leaving.key !== sceneKey && <div key={leaving.key} ref={leavingScene} className="motion-leaving" aria-hidden="true"
      style={{ top: leaving.top, left: leaving.left, width: leaving.width }}>
      {leaving.page}
    </div>}
    <div key={sceneKey} ref={scene} className="motion-scene" data-motion-scene={sceneKey} data-opening={step === 0 || undefined}>
      {children}
    </div>
  </div>;
}
