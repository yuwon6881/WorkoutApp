import { createContext, useContext, useSyncExternalStore } from 'react';

/// Whether the page this is drawn on lies under the open workout. Its clocks stand still meanwhile.
export const CoveredPageContext = createContext(false);

// Dragging the sheet down shows the page under it again, before the sheet has closed.
let dragged = false;
const listeners = new Set<() => void>();

export function sheetDragged(active: boolean): void {
  if (dragged === active) return;
  dragged = active;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function usePageCovered(): boolean {
  const covered = useContext(CoveredPageContext);
  const shownByDrag = useSyncExternalStore(subscribe, () => dragged, () => false);
  return covered && !shownByDrag;
}
