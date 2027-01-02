import { useEffect, useSyncExternalStore } from 'react';
import { leavingGuarded, onLeaveGuardChange } from './leaveGuard';

/// An app update reloads the page, so it is not offered (app/useAppUpdate.ts) while the open page holds
/// something only it has: a program being built or edited (lib/leaveGuard.ts), or what is held here.
const holds = new Set<object>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach(listener => listener());

export function holdUpdate(): () => void {
  const hold = {};
  holds.add(hold);
  tell();
  return () => { if (holds.delete(hold)) tell(); };
}

export function updateHeld(): boolean {
  return holds.size > 0 || leavingGuarded();
}

export function onUpdateHoldChange(listener: () => void): () => void {
  listeners.add(listener);
  const offGuard = onLeaveGuardChange(listener);
  return () => { listeners.delete(listener); offGuard(); };
}

/// Holds the update while a page outside a dialog has something typed or shown that a reload would lose.
export function useHoldUpdate(holding: boolean): void {
  useEffect(() => holding ? holdUpdate() : undefined, [holding]);
}

export function useUpdateHeld(): boolean {
  return useSyncExternalStore(onUpdateHoldChange, updateHeld);
}
