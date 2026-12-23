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

function copyOf(dialog: HTMLDialogElement) {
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

/// Call while the dialog is still on the page. The exit plays only once it has really been removed:
/// React also runs this cleanup for a dialog it is about to bring straight back.
export function leaveWithMotion(dialog: HTMLDialogElement | null) {
  if (!dialog?.open || document.hidden || 'leaving' in dialog.dataset || reducedMotion()) return;
  const layer = document.createElement('div');
  if (typeof layer.showPopover !== 'function' || typeof layer.animate !== 'function') return;

  const draggedAway = Boolean(dialog.style.transform);
  const leaving = draggedAway ? null : copyOf(dialog);
  const scrimStyle = getComputedStyle(dialog, '::backdrop');
  const scrim = document.createElement('div');
  scrim.className = 'modal-exit-scrim';
  scrim.style.background = scrimStyle.backgroundColor;
  scrim.style.backdropFilter = scrimStyle.backdropFilter;
  const before = new Set(openDialogs());

  queueMicrotask(() => {
    if (dialog.isConnected) return;
    const duration = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--motion-exit')) || FALLBACK_MS;
    const timing = { duration, easing: LEAVE, fill: 'forwards' as const };
    layer.className = 'modal-exit';
    layer.popover = 'manual';
    layer.inert = true;
    layer.setAttribute('aria-hidden', 'true');
    // A dialog that opened in this one's place brings its own backdrop.
    const replaced = openDialogs().some(other => !before.has(other));
    if (!replaced) layer.append(scrim);
    if (leaving) layer.append(leaving.copy);
    if (!layer.childNodes.length) return;
    document.body.append(layer);
    layer.showPopover();
    leaving?.restoreScroll();
    scrim.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, easing: 'ease' });
    leaving?.copy.animate([
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: leaving.sheet ? 'translateY(56px)' : 'translateY(10px) scale(.98)' }
    ], timing);
    window.setTimeout(() => layer.remove(), duration);
  });
}
