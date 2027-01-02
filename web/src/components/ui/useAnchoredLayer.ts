import { useCallback, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';
import { restingBox } from '../../lib/restingBox';

export type AnchoredLayerOptions = {
  open: boolean;
  /** Drawn as a bottom sheet instead, which the stylesheet places: nothing is measured or watched. */
  sheet?: boolean;
  triggerRef: RefObject<HTMLElement | null>;
  layerRef: RefObject<HTMLElement | null>;
  align?: 'start' | 'end';
  /** At least as wide as the trigger, growing only when the content needs more. */
  matchTriggerWidth?: boolean;
  minWidth?: number;
  maxWidth?: number;
  maxHeight?: number;
  offset?: number;
  dependencies?: unknown[];
};

export type AnchoredLayerGeometry = {
  triggerRect: Pick<DOMRectReadOnly, 'top' | 'bottom' | 'left' | 'right' | 'width'>;
  originRect: Pick<DOMRectReadOnly, 'top' | 'left' | 'width' | 'height'>;
  offsetWidth: number;
  offsetHeight: number;
  scrollWidth: number;
  scrollHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  align?: 'start' | 'end';
  matchTriggerWidth?: boolean;
  minWidth?: number;
  maxWidth?: number;
  maxHeight?: number;
  offset?: number;
};

const HIDDEN_LAYER_STYLE: CSSProperties = {
  position: 'fixed',
  top: 0,
  left: 0,
  visibility: 'hidden',
  pointerEvents: 'none'
};

const PROBE_SIZE = 100;

/** A list narrower than the field it opens from reads as a stray box, so a matched layer takes the
    trigger's width as its floor and lets longer content widen it up to `maxWidth`. */
function layerWidthRange(triggerWidth: number, matchTriggerWidth: boolean, minWidth: number, maxWidth: number) {
  return matchTriggerWidth
    ? { min: Math.max(minWidth, triggerWidth), max: Math.max(maxWidth, triggerWidth) }
    : { min: minWidth, max: maxWidth };
}

/**
 * Measures the viewport origin and scale of the `position: fixed` containing block for a layer
 * using a short-lived unstyled probe sibling. Measuring the layer directly is skewed whenever the
 * layer itself runs a `@keyframes` transform animation, because CSS animations override inline
 * `transform: none`.
 */
export function measureContainingBlock(parent: HTMLElement): {
  top: number;
  left: number;
  scaleX: number;
  scaleY: number;
} {
  const probe = parent.ownerDocument.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText =
    `position:fixed;top:0;left:0;width:${PROBE_SIZE}px;height:${PROBE_SIZE}px;` +
    'margin:0;padding:0;border:0;transform:none;animation:none;transition:none;' +
    'visibility:hidden;pointer-events:none;';
  parent.appendChild(probe);
  try {
    const rect = probe.getBoundingClientRect();
    return {
      top: rect.top,
      left: rect.left,
      scaleX: rect.width > 0 ? rect.width / PROBE_SIZE : 1,
      scaleY: rect.height > 0 ? rect.height / PROBE_SIZE : 1
    };
  } finally {
    probe.remove();
  }
}

export function computeAnchoredLayerStyle({
  triggerRect,
  originRect,
  offsetWidth,
  offsetHeight,
  scrollWidth,
  scrollHeight,
  viewportWidth,
  viewportHeight,
  align = 'start',
  matchTriggerWidth = false,
  minWidth = 120,
  maxWidth = 260,
  maxHeight = 260,
  offset = 5
}: AnchoredLayerGeometry): CSSProperties {
  const viewportPadding = 8;
  const availableBelow = Math.max(0, viewportHeight - triggerRect.bottom - viewportPadding);
  const availableAbove = Math.max(0, triggerRect.top - viewportPadding);
  const resolvedMaxHeight = Math.min(maxHeight, Math.max(120, Math.max(availableBelow, availableAbove)));

  const widths = layerWidthRange(triggerRect.width, matchTriggerWidth, minWidth, maxWidth);
  const fallbackWidth = Math.max(widths.min, Math.min(widths.max, scrollWidth || triggerRect.width));
  const measuredWidth = originRect.width > 0 ? originRect.width : fallbackWidth;
  const measuredHeight = originRect.height > 0
    ? Math.min(originRect.height, resolvedMaxHeight)
    : Math.min(scrollHeight, resolvedMaxHeight);
  const opensAbove = availableBelow < measuredHeight && availableAbove > availableBelow;

  // A dropdown wider than its field grows toward the middle of the page, so one at the trailing edge
  // never pokes out past the content it lines up with.
  const growsBack = matchTriggerWidth && measuredWidth > triggerRect.width + 1
    && triggerRect.left + triggerRect.width / 2 > viewportWidth / 2;
  const alignedLeft = align === 'end' || growsBack
    ? triggerRect.right - measuredWidth
    : triggerRect.left;
  const viewportLeft = Math.min(
    Math.max(viewportPadding, alignedLeft),
    Math.max(viewportPadding, viewportWidth - measuredWidth - viewportPadding)
  );
  const viewportTop = opensAbove
    ? Math.max(viewportPadding, triggerRect.top - measuredHeight - offset)
    : Math.min(
        Math.max(viewportPadding, viewportHeight - measuredHeight - viewportPadding),
        triggerRect.bottom + offset
      );

  // An ancestor with a transform or active transform animation becomes the containing block for
  // position: fixed descendants, shifting (0, 0) from the viewport to that ancestor's box.
  const scaleX = offsetWidth > 0 && originRect.width > 0 ? originRect.width / offsetWidth : 1;
  const scaleY = offsetHeight > 0 && originRect.height > 0 ? originRect.height / offsetHeight : 1;
  const left = (viewportLeft - originRect.left) / scaleX;
  const top = (viewportTop - originRect.top) / scaleY;

  return {
    position: 'fixed',
    left: `${left}px`,
    right: 'auto',
    top: `${top}px`,
    minWidth: `min(${widths.min}px, calc(100vw - 16px))`,
    maxWidth: `min(${widths.max}px, calc(100vw - 16px))`,
    maxHeight: `${resolvedMaxHeight}px`,
    zIndex: 1000,
    // It grows out of the corner it shares with its trigger, moving away from it.
    transformOrigin: `${alignedLeft < triggerRect.left ? 'right' : 'left'} ${opensAbove ? 'bottom' : 'top'}`,
    ['--layer-lift' as string]: opensAbove ? '4px' : '-4px'
  };
}

export function useAnchoredLayer({
  open,
  sheet = false,
  triggerRef,
  layerRef,
  align = 'start',
  matchTriggerWidth = false,
  minWidth = 120,
  maxWidth = 260,
  maxHeight = 260,
  offset = 5,
  dependencies = []
}: AnchoredLayerOptions) {
  const [style, setStyle] = useState<CSSProperties | null>(null);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  const positionLayer = useCallback(() => {
    const trigger = triggerRef.current;
    const layer = layerRef.current;
    if (!trigger || !layer) return;

    const triggerRect = restingBox(trigger);
    const viewportPadding = 8;
    const availableBelow = Math.max(0, window.innerHeight - triggerRect.bottom - viewportPadding);
    const availableAbove = Math.max(0, triggerRect.top - viewportPadding);
    const resolvedMaxHeight = Math.min(maxHeight, Math.max(120, Math.max(availableBelow, availableAbove)));
    const widths = layerWidthRange(triggerRect.width, matchTriggerWidth, minWidth, maxWidth);

    const prevCssText = layer.style.cssText;
    layer.style.position = 'fixed';
    layer.style.top = '0px';
    layer.style.left = '0px';
    layer.style.right = 'auto';
    layer.style.bottom = 'auto';
    layer.style.transform = 'none';
    layer.style.minWidth = `min(${widths.min}px, calc(100vw - 16px))`;
    layer.style.maxWidth = `min(${widths.max}px, calc(100vw - 16px))`;
    layer.style.maxHeight = `${resolvedMaxHeight}px`;

    const offsetWidth = layer.offsetWidth;
    const offsetHeight = layer.offsetHeight;
    const scrollWidth = layer.scrollWidth;
    const scrollHeight = layer.scrollHeight;
    const parent = layer.parentElement;
    const originRect = parent
      ? (() => {
          const block = measureContainingBlock(parent);
          return {
            top: block.top,
            left: block.left,
            width: offsetWidth * block.scaleX,
            height: offsetHeight * block.scaleY
          };
        })()
      : layer.getBoundingClientRect();
    layer.style.cssText = prevCssText;

    const nextStyle = computeAnchoredLayerStyle({
      triggerRect,
      originRect,
      offsetWidth,
      offsetHeight,
      scrollWidth,
      scrollHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      align,
      matchTriggerWidth,
      minWidth,
      maxWidth,
      maxHeight,
      offset
    });

    setStyle(prev => {
      if (
        prev &&
        prev.position === nextStyle.position &&
        prev.left === nextStyle.left &&
        prev.right === nextStyle.right &&
        prev.top === nextStyle.top &&
        prev.minWidth === nextStyle.minWidth &&
        prev.maxWidth === nextStyle.maxWidth &&
        prev.maxHeight === nextStyle.maxHeight &&
        prev.transformOrigin === nextStyle.transformOrigin
      ) {
        return prev;
      }
      return nextStyle;
    });
  }, [align, matchTriggerWidth, minWidth, maxWidth, maxHeight, offset, triggerRef, layerRef]);

  // Portaling the anchored layer keeps it above scrollers, clipped cards, drawers, and modal backdrops.
  useLayoutEffect(() => {
    if (!open) {
      setPortalTarget(null);
      setStyle(null);
      return;
    }
    const dialog = triggerRef.current?.closest('dialog')
      ?? [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].at(-1);
    setPortalTarget((dialog as HTMLElement | null) ?? document.body);
  }, [open, triggerRef]);

  useLayoutEffect(() => {
    if (!open || !portalTarget || sheet) return;
    positionLayer();
    // What moves inside the layer (its own list scrolling, a row's hover) leaves the trigger in place.
    const handleMove = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && layerRef.current?.contains(target)) return;
      positionLayer();
    };
    window.addEventListener('resize', positionLayer);
    document.addEventListener('scroll', handleMove, true);
    document.addEventListener('animationend', handleMove, true);
    document.addEventListener('transitionend', handleMove, true);
    return () => {
      window.removeEventListener('resize', positionLayer);
      document.removeEventListener('scroll', handleMove, true);
      document.removeEventListener('animationend', handleMove, true);
      document.removeEventListener('transitionend', handleMove, true);
    };
  }, [open, sheet, portalTarget, positionLayer, layerRef, ...dependencies]);

  return { portalTarget, style: open ? (style ?? HIDDEN_LAYER_STYLE) : null, positionLayer };
}
