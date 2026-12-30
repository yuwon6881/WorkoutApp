import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from './Button';
import { useSheetDrag } from './useSheetDrag';
import { joinDialogStack } from './dialogStack';
import { leaveWithMotion } from './modalExit';
import { backStack } from '../../lib/backStack';
import { ModalHostContext } from './ModalHost';

let openDialogs = 0;
// Longer than any exit animation, so a missed animationend (a hidden tab) never strands a dialog.
const EXIT_FALLBACK_MS = 420;

const ModalDismiss = createContext<(() => void) | null>(null);

/// The enclosing dialog's own close, with its exit motion, for content that draws its own header.
export function useModalDismiss() {
  return useContext(ModalDismiss);
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

// Native dialogs do not stop the page behind them from scrolling, so a swipe that reaches the end
// of a sheet would carry on into the tab underneath.
function lockPageScroll() {
  openDialogs += 1;
  const root = document.documentElement;
  // The page loses its scrollbar while a dialog is open; padding takes its place, so nothing behind moves.
  if (openDialogs === 1) root.style.setProperty('--page-gutter', `${window.innerWidth - root.clientWidth}px`);
  root.classList.add('dialog-open');
  return () => {
    openDialogs = Math.max(0, openDialogs - 1);
    if (openDialogs === 0) document.documentElement.classList.remove('dialog-open');
  };
}

export function Modal({ title, children, onClose, wide = false, headless = false, className = '', headerActions, animateExit = false }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** The content supplies its own header, including a way to close. The title stays the dialog's name. */
  headless?: boolean;
  className?: string;
  headerActions?: ReactNode;
  /** Plays the stylesheet's own `[data-leaving]` animation before the owner is asked to close. Every
      other dialog leaves with the shared motion once its owner unmounts it. */
  animateExit?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const host = useContext(ModalHostContext);
  const pointerStartedOnBackdrop = useRef(false);
  const leaving = useRef(false);

  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  // The owner decides whether the dialog closes, by unmounting it; unmounting closes the native
  // dialog. A guarded owner (unsaved changes) may keep it, so the dialog must stay shown and a sheet
  // dragged away must come back rather than leave an invisible dialog holding the page's scroll lock.
  const closeNow = useCallback(() => {
    leaving.current = false;
    onClose();
    window.requestAnimationFrame(() => {
      const el = ref.current;
      if (!mounted.current || !el) return;
      if (!el.open) el.showModal();
      delete el.dataset.leaving;
      el.style.transition = '';
      el.style.transform = '';
    });
  }, [onClose]);

  // The exit plays first and the owner hears about it once it ends, so the dialog leaves the way it
  // arrived instead of vanishing. Repeated requests while it leaves are the same request.
  const close = useCallback(() => {
    const el = ref.current;
    if (!animateExit || !el || prefersReducedMotion()) { closeNow(); return; }
    if (leaving.current) return;
    leaving.current = true;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      el.removeEventListener('animationend', onEnd);
      window.clearTimeout(fallback);
      closeNow();
    };
    const onEnd = (event: AnimationEvent) => { if (event.target === el) finish(); };
    const fallback = window.setTimeout(finish, EXIT_FALLBACK_MS);
    el.addEventListener('animationend', onEnd);
    el.dataset.leaving = '';
  }, [animateExit, closeNow]);
  const latestClose = useRef(close);
  latestClose.current = close;

  useEffect(() => {
    const el = ref.current;
    const leaveStack = el ? joinDialogStack(el) : undefined;
    el?.showModal();
    // The close button is the first focusable control; landing there reads as "close" before the
    // content. Focus the dialog itself so its name is announced and nothing is pressed by accident.
    if (el && document.activeElement?.closest('dialog > header') && !el.querySelector('[autofocus], .issue-focus')) el.focus();
    const unlock = lockPageScroll();
    // Back (the Android gesture, or the browser button) closes the top dialog first.
    const leaveBackStack = backStack()?.openOverlay(() => latestClose.current());
    return () => { leaveBackStack?.(); unlock(); el?.close(); leaveStack?.(); };
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    return () => leaveWithMotion(el);
  }, []);

  // Sticky content (such as a picker's group headings) sits just below the sticky dialog header,
  // whose height changes with a wrapping title and the layout width.
  useEffect(() => {
    const el = ref.current;
    const header = el?.querySelector<HTMLElement>(':scope > header');
    if (!el || !header || typeof ResizeObserver === 'undefined') return;
    // The exact layout height: offsetHeight rounds to a whole pixel, which can leave a slit of
    // scrolling rows between the header and what pins under it. The border box is unaffected by
    // the open and close transforms.
    const publish = (height: number) => el.style.setProperty('--modal-header-height', `${height}px`);
    publish(header.offsetHeight);
    const observer = new ResizeObserver(([entry]) => publish(entry?.borderBoxSize?.[0]?.blockSize ?? header.offsetHeight));
    observer.observe(header, { box: 'border-box' });
    return () => observer.disconnect();
  }, [headless]);

  // A dialog is centred (a sheet sits on the bottom edge), so when its content gets shorter, such as
  // switching to a tab with less to show, its edges move and the control just pressed slides away
  // from the pointer. Remember the tallest it has been and keep that as its floor: it still grows
  // for taller content, but never shrinks under the user. The floor is capped by the stylesheet.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined' || el.classList.contains('workout-sheet')) return;
    let tallest = 0;
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
      if (height <= tallest) return;
      tallest = height;
      el.style.setProperty('--modal-min-height', `${height}px`);
    });
    observer.observe(el, { box: 'border-box' });
    return () => observer.disconnect();
  }, []);

  // A dragged sheet has already left the screen under the finger; it must not play the exit again.
  const drag = useSheetDrag(ref, closeNow);

  const handlePointerDown = (e: React.PointerEvent<HTMLDialogElement>) => {
    const el = ref.current;
    if (el && e.target === el) {
      const rect = el.getBoundingClientRect();
      pointerStartedOnBackdrop.current = (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      );
    } else {
      pointerStartedOnBackdrop.current = false;
    }
    drag.onPointerDown(e);
  };

  const handleClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    const el = ref.current;
    if (!el || e.target !== el || !pointerStartedOnBackdrop.current) return;
    const rect = el.getBoundingClientRect();
    const isOutside = (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
    if (isOutside) close();
  };

  const dialog = <dialog ref={ref} tabIndex={-1} className={`modal ${wide ? 'wide' : ''} ${headless ? 'headless' : ''} ${className}`.trim()}
    onPointerDown={handlePointerDown} onPointerMove={drag.onPointerMove} onPointerUp={drag.onPointerUp} onPointerCancel={drag.onPointerCancel}
    onClick={handleClick} onCancel={e => {
      e.preventDefault();
      // React bubbles cancel events through nested dialogs; Escape belongs to the top dialog.
      e.stopPropagation();
      if (e.currentTarget.dataset.tooltipEscapeHandled === 'true') {
        delete e.currentTarget.dataset.tooltipEscapeHandled;
        const help = e.currentTarget.querySelector<HTMLButtonElement>('.info-tooltip-trigger');
        window.requestAnimationFrame(() => help?.focus());
        return;
      }
      close();
    }} aria-label={title}>
    {!headless && <header>
      <h2 title={title}>{title}</h2>
      <div className="modal-header-actions">
        {headerActions}
        <Button variant="tertiary" aria-label="Close dialog" onClick={close}><X size={20} /></Button>
      </div>
    </header>}
    <ModalDismiss.Provider value={close}>{children}</ModalDismiss.Provider>
  </dialog>;
  return host ? createPortal(dialog, host) : dialog;
}
