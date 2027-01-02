import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject
} from 'react';

import { glideTo } from '../../lib/glide';

const fallbackEase = 'cubic-bezier(.22,.9,.24,1)';

/// How long and in what rhythm a movement plays, as the stylesheet says.
export function motionTiming(variable: string, fallback: number) {
  const styles = getComputedStyle(document.documentElement);
  const value = styles.getPropertyValue(variable).trim();
  const duration = value.endsWith('ms')
    ? Number.parseFloat(value)
    : value.endsWith('s')
      ? Number.parseFloat(value) * 1000
      : Number.NaN;
  return {
    duration: Number.isFinite(duration) ? duration : fallback,
    easing: styles.getPropertyValue('--motion-ease').trim() || fallbackEase,
    fill: 'both' as const
  };
}

export function useReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(media.matches);
    
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  return reduced;
}

/// Content that is replaced in place (a new period, a new filter) settles upward into position.
/// The motion is vertical so a full-width panel never extends past the screen edge while it moves.
export function MotionPanel({
  motionKey,
  children,
  className = '',
  animateOnMount = false
}: {
  motionKey: string;
  children: ReactNode;
  className?: string;
  animateOnMount?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const first = useRef(true);

  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;

    if (first.current) {
      first.current = false;
      if (!animateOnMount) return;
    }

    if (reduced) return;

    const animation = node.animate(
      [
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'translateY(0)' }
      ],
      motionTiming('--motion-exit', 180)
    );

    animation.onfinish = () => {
      node.style.removeProperty('opacity');
      node.style.removeProperty('transform');
    };

    return () => {
      animation.cancel();
      node.style.removeProperty('opacity');
      node.style.removeProperty('transform');
    };
  }, [motionKey, reduced, animateOnMount]);

  return (
    <div ref={panel} className={`motion-panel ${className}`.trim()} data-motion-panel={motionKey}>
      {children}
    </div>
  );
}

const GLIDE_MS = 360;

/// Keeps a marker on the chosen one of its container's items. Choosing another glides it there
/// (lib/glide.ts); a change of layout (a resize, returning from another app, an item before it growing)
/// puts it straight on its item, so a transient measurement never visibly bounces. A caller whose items
/// come and go passes what they are as `items`, since a new one can push the chosen one along.
export function useSelectionMarker(root: RefObject<HTMLElement | null>, marker: RefObject<HTMLElement | null>, active: string | undefined, reduced: boolean, items = '') {
  const placedOn = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    const container = root.current;
    const indicator = marker.current;
    if (!container || !indicator) return;

    const choices = () => [...container.querySelectorAll<HTMLElement>('[data-selection-key]')];
    const chosenBox = () => {
      const selected = choices().find(element => element.dataset.selectionKey === active);
      return selected && { left: selected.offsetLeft, top: selected.offsetTop, width: selected.offsetWidth, height: selected.offsetHeight };
    };
    const measure = (glide: boolean) => {
      const box = chosenBox();
      indicator.hidden = !box;
      if (!box) { placedOn.current = undefined; return; }
      glideTo(indicator, box, glide && placedOn.current !== undefined && placedOn.current !== active && !reduced ? GLIDE_MS : null);
      placedOn.current = active;
    };
    // The observer also reports once on being attached, which must not cut a glide short.
    const layoutNow = () => JSON.stringify([container.offsetWidth, container.offsetHeight, chosenBox()]);
    let measured = layoutNow();
    let frame = 0;
    const scheduleMeasure = () => {
      if (layoutNow() === measured) return;
      measured = layoutNow();
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; measure(false); });
    };

    measure(true);
    const observer = new ResizeObserver(scheduleMeasure);
    for (const element of [container, ...choices()]) observer.observe(element, { box: 'border-box' });
    window.addEventListener('resize', scheduleMeasure);

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [active, items, marker, reduced, root]);
}

export function SelectionIndicator({
  active,
  className = '',
  style,
  id,
  role,
  ariaLabel,
  children
}: {
  active: string;
  className?: string;
  style?: CSSProperties;
  id?: string;
  role?: string;
  ariaLabel?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();

  useSelectionMarker(root, marker, active, reduced);

  return (
    <div
      ref={root}
      id={id}
      role={role}
      aria-label={ariaLabel}
      className={`selection-indicator ${className}`.trim()}
      data-motion-reduced={reduced || undefined}
      style={style}
    >
      <span ref={marker} className="selection-indicator-marker" aria-hidden="true" />
      {children}
    </div>
  );
}
