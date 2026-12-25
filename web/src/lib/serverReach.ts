type Listener = (reached: boolean) => void;
const listeners = new Set<Listener>();

/// Told by every API request whether something answered as the Workout API does (lib/api.ts), so one
/// failed read anywhere is known everywhere, and so is the first that gets through again.
export function reportReach(reached: boolean): void {
  for (const listener of listeners) listener(reached);
}

export function onReach(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
