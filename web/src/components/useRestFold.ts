import { useLayoutEffect, type RefObject } from 'react';

export type Box = { left: number; top: number; width: number; height: number };
type Clock = Box & { fontSize: number; /** How far its first digit starts from its own left edge. */ indent: number };
export type RestLayout = { bounds: Box; clock: Clock; button: Box };

const middle = (box: Box) => box.top + box.height / 2;

/// Where the full screen has to end up to stand exactly on the docked bar, as the stylesheet reads it.
export function foldOnto(bar: RestLayout, screen: RestLayout): Record<string, string> {
  const inset = [
    bar.bounds.top - screen.bounds.top,
    screen.bounds.left + screen.bounds.width - bar.bounds.left - bar.bounds.width,
    screen.bounds.top + screen.bounds.height - bar.bounds.top - bar.bounds.height,
    bar.bounds.left - screen.bounds.left
  ];
  const scale = bar.clock.fontSize / screen.clock.fontSize;
  return {
    '--bar-inset': inset.map(edge => `${edge}px`).join(' '),
    '--bar-clock-x': `${bar.clock.left + bar.clock.indent - screen.clock.left - screen.clock.indent * scale}px`,
    '--bar-clock-y': `${middle(bar.clock) - screen.clock.top - screen.clock.height * scale / 2}px`,
    '--bar-clock-scale': String(scale),
    '--bar-buttons-y': `${middle(bar.button) - middle(screen.button)}px`
  };
}

/** Where an element stands by layout, whatever an animation has it drawn as at the moment. */
function boxOf(element: HTMLElement): Box {
  let left = 0;
  let top = 0;
  for (let at: HTMLElement | null = element; at; at = at.offsetParent as HTMLElement | null) {
    left += at.offsetLeft + (at === element ? 0 : at.clientLeft);
    top += at.offsetTop + (at === element ? 0 : at.clientTop);
  }
  return { left, top, width: element.offsetWidth, height: element.offsetHeight };
}

function partsOf(root: HTMLElement) {
  return {
    clock: root.querySelector<HTMLElement>('.rest-dock-value'),
    next: root.querySelector<HTMLElement>('.rest-dock-next'),
    button: root.querySelector<HTMLElement>('.rest-dock-actions button')
  };
}

function layoutOf(root: HTMLElement): RestLayout | null {
  const { clock, button } = partsOf(root);
  if (!clock || !button) return null;
  const style = getComputedStyle(clock);
  return {
    bounds: boxOf(root),
    clock: { ...boxOf(clock), fontSize: Number.parseFloat(style.fontSize), indent: Number.parseFloat(style.textIndent) },
    button: boxOf(button)
  };
}

/// Keeps the full-screen rest told where the bar under it stands, so it can grow out of that bar and fold
/// back into it (WorkoutRest.css). The first measure comes with the first layout, before anything is
/// drawn; after that only a change of size, such as a turned phone or a longer name, measures again.
export function useRestFold(barRef: RefObject<HTMLElement | null>, screenRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const bar = barRef.current;
    const screen = screenRef.current;
    const dialog = screen?.closest('dialog');
    if (!bar || !screen || !dialog) return;
    const observer = new ResizeObserver(() => {
      if (!dialog.open) return;
      const [from, to] = [layoutOf(bar), layoutOf(screen)];
      if (!from || !to) return;
      for (const [name, value] of Object.entries(foldOnto(from, to))) dialog.style.setProperty(name, value);
      dialog.dataset.folds = '';
    });
    const parts = [bar, screen, partsOf(bar).clock, partsOf(screen).clock, partsOf(screen).next];
    for (const part of parts) if (part) observer.observe(part);
    return () => observer.disconnect();
  }, [barRef, screenRef]);
}
