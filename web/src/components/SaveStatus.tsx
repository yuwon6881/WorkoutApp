import { AlertTriangle, CheckCircle2, Cloud } from 'lucide-react';
import { LiftLoader } from './ui/LiftLoader';

/// The header's save word and icon, shown only while a save is slow or has a problem. Being offline
/// is said in the same place by OfflineStatus.tsx.
export function SaveStatus({ state }: { state: string }) {
  return <><StatusIcon state={state} /> {statusTitle(state)}</>;
}

function StatusIcon({ state }: { state: string }) {
  if (state === 'saving' || state === 'connecting') return <LiftLoader size="sm" />;
  if (state === 'failed' || state === 'signed-out') return <AlertTriangle size={14} />;
  if (state === 'saved') return <CheckCircle2 size={14} />;
  return <Cloud size={14} />;
}

function statusTitle(state: string): string {
  return { connecting: 'Connecting', saving: 'Saving…', saved: 'Saved', failed: 'Not saved', 'signed-out': 'Signed out' }[state] ?? '';
}
