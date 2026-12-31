/// Dialogs opened over one another read as a stack of cards. The one in front keeps its place, and each
/// one behind it steps back until only its top edge shows above the next, so what is still open, and how
/// much of it, can be seen. A dialog whose top already shows, such as the workout under a keypad, stays
/// where it is: the lighter scrim between the two (surfaces.css) is enough.
const EDGE = 10;
const INSET = 12;
/** Clear of the window's own edge, however deep the stack. */
const NEAREST_TOP = 6;

export type Card = { top: number; width: number; height: number };
/** How far a card behind moves up, and the size it is drawn at about its own centre. */
export type StepBack = { rise: number; scale: number };

/// Front card first. Null leaves a card alone.
export function stepBacks([front, ...behind]: readonly Card[]): (StepBack | null)[] {
  if (!front) return [];
  // No edge can show above a dialog that fills the window, such as the full-screen rest. What it covers
  // keeps its place, or it would be seen moving back as that dialog leaves.
  if (front.top <= 0) return [null, ...stepBacks(behind)];
  let { top, width: drawn, width: natural } = front;
  return [null, ...behind.map(card => {
    const edge = Math.max(Math.min(NEAREST_TOP, top), top - EDGE);
    if (card.top <= edge) {
      top = card.top;
      drawn = natural = card.width;
      return null;
    }
    // A card wider than the one in front shows at its sides already; any other is drawn a little narrower.
    const scale = card.width > natural ? 1 : Math.min(1, (drawn - 2 * INSET) / card.width);
    const rise = card.top - edge;
    top = edge;
    natural = card.width;
    drawn = card.width * scale;
    return { rise, scale };
  })];
}

const open: HTMLDialogElement[] = [];
let queued = false;

/// The Android WebView loses touches inside a transformed element that holds a dialog (ModalHost.ts), so
/// a dialog with the front one inside it is lifted by its own insets there and keeps its size.
const keepsUntransformed = (dialog: HTMLDialogElement) =>
  document.documentElement.dataset.shell === 'android' && open.some(other => other !== dialog && dialog.contains(other));

/** Where the dialog sits by layout, whatever it is drawn as and wherever an animation has it. */
function cardOf(dialog: HTMLDialogElement): Card {
  const lifted = dialog.dataset.behind === 'lifted' ? Number.parseFloat(dialog.style.getPropertyValue('--behind-rise')) || 0 : 0;
  return { top: dialog.offsetTop + lifted, width: dialog.offsetWidth, height: dialog.offsetHeight };
}

function arrange() {
  queued = false;
  const cards = open.map(cardOf).reverse();
  const steps = stepBacks(cards).reverse();
  open.forEach((dialog, index) => {
    const step = steps[index];
    if (!step) {
      delete dialog.dataset.behind;
      return;
    }
    const lifted = keepsUntransformed(dialog);
    // Scaling about the centre lowers the top edge by half of what the height loses.
    const settle = lifted ? 0 : cards[cards.length - 1 - index].height * (1 - step.scale) / 2;
    dialog.style.setProperty('--behind-rise', `${step.rise + settle}px`);
    dialog.style.setProperty('--behind-scale', String(step.scale));
    dialog.dataset.behind = lifted ? 'lifted' : 'stepped';
  });
}

/** One dialog closing as another opens in its place moves nothing, so a commit's changes settle together. */
function arrangeSoon() {
  if (queued) return;
  queued = true;
  queueMicrotask(arrange);
}

/// Call before the dialog is shown, so its scrim is already the one for its place in the stack.
export function joinDialogStack(dialog: HTMLDialogElement): () => void {
  if (open.length > 0) dialog.dataset.over = '';
  open.push(dialog);
  arrangeSoon();
  // A dialog grows as its content arrives, and what stands behind it moves to match.
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(arrangeSoon);
  observer?.observe(dialog, { box: 'border-box' });
  window.addEventListener('resize', arrangeSoon);
  return () => {
    observer?.disconnect();
    window.removeEventListener('resize', arrangeSoon);
    const index = open.indexOf(dialog);
    if (index >= 0) open.splice(index, 1);
    delete dialog.dataset.behind;
    delete dialog.dataset.over;
    arrangeSoon();
  };
}
