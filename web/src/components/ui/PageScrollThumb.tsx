import { useEffect, useRef } from 'react';
import { scrollTopForThumb, thumbGeometry, type ScrollMetrics, type ScrollTrack } from '../../lib/pageScrollThumb';
import './PageScrollThumb.css';

const TOUCH = '(pointer: coarse)';
const GAP = 6;
const IDLE_MS = 1200;

/// The page's scroll thumb on touch screens (a fast scroller, as long Android and iOS lists use):
/// shown while the page moves, kept between the top bar and the dock where it can be seen, and
/// draggable to jump through a long page. Mouse and trackpad layouts keep the browser's scrollbar.
/// It is decorative to assistive technology; the page itself stays the keyboard scroll surface.
export function PageScrollThumb() {
  const thumbRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const thumb = thumbRef.current;
    const query = window.matchMedia?.(TOUCH);
    if (!thumb || !query) return;
    const root = document.documentElement;
    let frame = 0;
    let idle = 0;
    let drag: { pointerId: number; offset: number } | null = null;

    const metrics = (): ScrollMetrics => ({ scrollTop: window.scrollY, scrollHeight: root.scrollHeight, viewportHeight: window.innerHeight });
    const track = (): ScrollTrack => {
      const topbar = document.querySelector('.workspace > .topbar')?.getBoundingClientRect();
      const dock = document.querySelector('.bottom-nav')?.getBoundingClientRect();
      const top = Math.max(0, topbar && topbar.height > 0 ? topbar.bottom : 0) + GAP;
      const bottom = (dock && dock.height > 0 ? dock.top : window.innerHeight) - GAP;
      return { top, bottom };
    };
    const place = () => {
      frame = 0;
      const geometry = thumbGeometry(metrics(), track());
      if (!geometry) { thumb.dataset.visible = 'false'; return; }
      thumb.style.transform = `translateY(${geometry.top}px)`;
      thumb.style.height = `${geometry.height}px`;
    };
    const show = () => {
      if (!query.matches) return;
      if (!frame) frame = requestAnimationFrame(place);
      if (thumbGeometry(metrics(), track())) thumb.dataset.visible = 'true';
      window.clearTimeout(idle);
      if (!drag) idle = window.setTimeout(() => { thumb.dataset.visible = 'false'; }, IDLE_MS);
    };
    const sync = () => {
      root.toggleAttribute('data-page-thumb', query.matches);
      if (!query.matches) thumb.dataset.visible = 'false';
    };

    const onPointerDown = (event: PointerEvent) => {
      if (thumb.dataset.visible !== 'true') return;
      event.preventDefault();
      drag = { pointerId: event.pointerId, offset: event.clientY - thumb.getBoundingClientRect().top };
      thumb.setPointerCapture(event.pointerId);
      thumb.dataset.dragging = 'true';
      window.clearTimeout(idle);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const height = thumb.getBoundingClientRect().height;
      window.scrollTo({ top: scrollTopForThumb(event.clientY - drag.offset, height, metrics(), track()), behavior: 'instant' });
    };
    const onPointerEnd = (event: PointerEvent) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag = null;
      delete thumb.dataset.dragging;
      show();
    };

    sync();
    query.addEventListener('change', sync);
    window.addEventListener('scroll', show, { passive: true });
    window.addEventListener('resize', show);
    thumb.addEventListener('pointerdown', onPointerDown);
    thumb.addEventListener('pointermove', onPointerMove);
    thumb.addEventListener('pointerup', onPointerEnd);
    thumb.addEventListener('pointercancel', onPointerEnd);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(idle);
      root.removeAttribute('data-page-thumb');
      query.removeEventListener('change', sync);
      window.removeEventListener('scroll', show);
      window.removeEventListener('resize', show);
      thumb.removeEventListener('pointerdown', onPointerDown);
      thumb.removeEventListener('pointermove', onPointerMove);
      thumb.removeEventListener('pointerup', onPointerEnd);
      thumb.removeEventListener('pointercancel', onPointerEnd);
    };
  }, []);

  return <div ref={thumbRef} className="page-scroll-thumb" data-visible="false" aria-hidden="true" />;
}
