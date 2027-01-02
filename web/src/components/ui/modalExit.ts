/// Owners close a dialog by unmounting it, which takes its element off the page at once. What is seen
/// leaving is therefore a copy: it has no names, takes no input and is gone in a fifth of a second,
/// and no owner has to know about it. Dialogs with an exit of their own (`animateExit`) and sheets
/// dragged off the screen have already left when they unmount, so they play nothing here.
const FALLBACK_MS = 180;
/** A longer dialog than this (the whole exercise library) costs more to copy than its exit is worth. */
const MOST_ELEMENTS = 1500;
const LEAVE = 'cubic-bezier(.4,0,1,1)';

const openDialogs = () => [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')];

function reducedMotion() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function copyOf(dialog: HTMLElement) {
  const source = [...dialog.querySelectorAll<HTMLElement>('*')];
  if (source.length > MOST_ELEMENTS) return null;
  const rect = dialog.getBoundingClientRect();
  // A plain element, so nothing that looks for an open dialog ever finds the copy.
  const copy = document.createElement('div');
  copy.className = dialog.className;
  copy.setAttribute('open', '');
  copy.style.cssText = dialog.style.cssText;
  for (const child of dialog.childNodes) copy.append(child.cloneNode(true));
  // A named radio would join the group of a live one and clear it.
  copy.querySelectorAll('[name]').forEach(field => field.removeAttribute('name'));
  Object.assign(copy.style, {
    position: 'fixed', inset: 'auto', left: `${rect.left}px`, top: `${rect.top}px`,
    width: `${rect.width}px`, height: `${rect.height}px`, margin: '0',
    minWidth: '0', maxWidth: 'none', minHeight: '0', maxHeight: 'none', boxSizing: 'border-box'
  });
  const scrolled = [dialog, ...source].flatMap((element, index) =>
    element.scrollTop || element.scrollLeft ? [[index, element.scrollTop, element.scrollLeft] as const] : []);
  const restoreScroll = () => {
    const targets = [copy, ...copy.querySelectorAll<HTMLElement>('*')];
    for (const [index, top, left] of scrolled) targets[index]?.scrollTo({ top, left, behavior: 'instant' });
  };
  return { copy, restoreScroll, sheet: Math.round(rect.bottom) >= window.innerHeight };
}

type Leaving = { copy: HTMLElement; restoreScroll: () => void; sheet: boolean };

/** Shows a copy leaving over everything else for one exit's length, then takes it off the page. */
function playExit(scrim: HTMLElement | null, leaving: Leaving | null, dropped: Keyframe) {
  const layer = document.createElement('div');
  const duration = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--motion-exit')) || FALLBACK_MS;
  const timing = { duration, easing: LEAVE, fill: 'forwards' as const };
  layer.className = 'modal-exit';
  layer.popover = 'manual';
  layer.inert = true;
  layer.setAttribute('aria-hidden', 'true');
  if (scrim) layer.append(scrim);
  if (leaving) layer.append(leaving.copy);
  if (!layer.childNodes.length) return;
  document.body.append(layer);
  layer.showPopover();
  leaving?.restoreScroll();
  scrim?.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, easing: 'ease' });
  leaving?.copy.animate([{ opacity: 1, transform: 'none' }, dropped], timing);
  window.setTimeout(() => layer.remove(), duration);
}

function scrimLike(style: CSSStyleDeclaration) {
  const scrim = document.createElement('div');
  scrim.className = 'modal-exit-scrim';
  scrim.style.background = style.backgroundColor;
  scrim.style.backdropFilter = style.backdropFilter;
  return scrim;
}

const canPlay = () => !document.hidden && !reducedMotion()
  && typeof HTMLElement.prototype.showPopover === 'function' && typeof HTMLElement.prototype.animate === 'function';

/// Call while the dialog is still on the page. The exit plays only once it has really been removed:
/// React also runs this cleanup for a dialog it is about to bring straight back.
export function leaveWithMotion(dialog: HTMLDialogElement | null) {
  if (!dialog?.open || 'leaving' in dialog.dataset || !canPlay()) return;
  const draggedAway = Boolean(dialog.style.transform);
  const leaving = draggedAway ? null : copyOf(dialog);
  const scrim = scrimLike(getComputedStyle(dialog, '::backdrop'));
  const before = new Set(openDialogs());

  queueMicrotask(() => {
    if (dialog.isConnected) return;
    // A dialog that opened in this one's place brings its own backdrop.
    const replaced = openDialogs().some(other => !before.has(other));
    playExit(replaced ? null : scrim, leaving,
      { opacity: 0, transform: leaving?.sheet ? 'translateY(56px)' : 'translateY(10px) scale(.98)' });
  });
}

/// The same for the bar of a minimized workout, which sinks as its page is left. Tapped, it is not seen
/// to leave: the workout it opens is already rising over its place.
export function barLeavesWithMotion(bar: HTMLElement | null) {
  if (!bar?.offsetWidth || !canPlay()) return;
  const leaving = copyOf(bar);
  const before = new Set(openDialogs());
  queueMicrotask(() => {
    if (bar.isConnected || openDialogs().some(dialog => !before.has(dialog))) return;
    playExit(null, leaving, { opacity: 0, transform: 'translateY(18px)' });
  });
}

/// The same for a dropdown or menu (FloatingPanel.tsx): a sheet sinks back off the screen with its
/// scrim, and a list by its trigger fades where it stands.
export function panelLeavesWithMotion(panel: HTMLElement | null) {
  if (!panel?.offsetWidth || !canPlay()) return;
  const sheet = panel.classList.contains('picker-sheet');
  const backdrop = sheet ? panel.previousElementSibling : null;
  const scrim = backdrop ? scrimLike(getComputedStyle(backdrop)) : null;
  const draggedAway = sheet && Boolean(panel.style.transform);
  const leaving = draggedAway ? null : copyOf(panel);

  queueMicrotask(() => {
    if (panel.isConnected) return;
    playExit(scrim, leaving, sheet ? { opacity: .6, transform: 'translateY(100%)' } : { opacity: 0, transform: 'none' });
  });
}
