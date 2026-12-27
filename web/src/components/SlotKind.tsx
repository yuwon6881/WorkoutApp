import type { ReactNode } from 'react';
import { slotKindLabel, type SlotItem } from '../lib/activeSlot';
import { CountTag } from './ui/CountTag';
import './SlotKind.css';

/// Whether the active plan is a program of several days or a single workout.
export function SlotKind({ kind }: { kind: SlotItem['kind'] }) {
  return <span className={`slot-kind is-${kind}`}>{slotKindLabel(kind)}</span>;
}

/// One kind of plan in the library, under its name and how many there are, so a program and a single
/// workout are never taken for each other.
export function LibraryGroup({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return <div className="library-group" role="group" aria-label={title}>
    <div className="library-group-heading"><strong>{title}</strong><CountTag>{count}</CountTag></div>
    {children}
  </div>;
}
