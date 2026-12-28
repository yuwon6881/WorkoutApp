import { useSyncExternalStore } from 'react';
import { leavingGuarded, onLeaveGuardChange } from '../../lib/leaveGuard';

const root = () => document.documentElement;

function subscribe(listener: () => void) {
  // `Modal` marks the page while any dialog is open.
  const observer = new MutationObserver(listener);
  observer.observe(root(), { attributes: true, attributeFilter: ['class'] });
  const offGuard = onLeaveGuardChange(listener);
  return () => { observer.disconnect(); offGuard(); };
}

const quiet = () => !root().classList.contains('dialog-open') && !leavingGuarded();

/// True while no dialog and no full-page editor is open, so a question nobody asked for interrupts nothing.
export function useQuietScreen(): boolean {
  return useSyncExternalStore(subscribe, quiet);
}
