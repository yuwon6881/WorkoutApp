/// Asks before something is left: it is handed what to do once leaving is settled.
type Guard = (go: () => void) => void;

let guard: Guard | null = null;
const listeners = new Set<() => void>();

function setGuard(next: Guard | null) {
  guard = next;
  listeners.forEach(listener => listener());
}

/// Holds the open page's say over every way out of it that is not its own button: the tabs, a link into
/// the app, a jump to Settings. One page at a time has one.
export function guardLeaving(next: Guard): () => void {
  setGuard(next);
  return () => { if (guard === next) setGuard(null); };
}

/// Whether a full-page editor is open, which nothing unasked should come up over.
export function leavingGuarded(): boolean {
  return guard !== null;
}

export function onLeaveGuardChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/// Goes at once, or once the page that would be left has agreed.
export function leaveThen(go: () => void): void {
  if (guard) guard(go);
  else go();
}
