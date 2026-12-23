import { useRef } from 'react';
import type { ReactNode } from 'react';
import { Lock } from 'lucide-react';
import { Button } from './ui/Button';

export interface SortableWeekChipProps {
  week: number;
  selected: boolean;
  dragging: boolean;
  /// Another week is being dragged and cannot be dropped here (a different block, or a week with passed days).
  dropBlocked?: boolean;
  dropSide: 'before' | 'after' | null;
  onSelect: () => void;
  onDragStart: () => void;
  onDragOver: (week: number, side: 'before' | 'after') => void;
  onDrop: (week?: number, side?: 'before' | 'after') => void;
  /// The drag ended without a drop, so nothing moves.
  onDragCancel: () => void;
  /// The week's actions, on the selected chip.
  menu?: ReactNode;
  /// A protected week can be opened but not dragged or deleted.
  lockReason?: string;
}

export function SortableWeekChip({
  week,
  selected,
  dragging,
  dropBlocked = false,
  dropSide,
  onSelect,
  onDragStart,
  onDragOver,
  onDrop,
  onDragCancel,
  menu,
  lockReason
}: SortableWeekChipProps) {
  const locked = !!lockReason;
  const pointer = useRef<{ id: number; startX: number; startY: number; armed: boolean; moved: boolean; timer?: number; scroller: HTMLElement | null; scrollStart: number; scrolling: boolean } | null>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const groupRef = useRef<HTMLSpanElement>(null);
  const suppressClick = useRef(false);
  // The browser's own drag cancels the pointer that started it, which is not the end of the drag.
  const nativeDrag = useRef(false);

  const clearPointer = () => {
    const current = pointer.current;
    if (current?.timer != null) window.clearTimeout(current.timer);
    pointer.current = null;
  };

  const calcSide = (clientX: number, target: HTMLElement): 'before' | 'after' => {
    const rect = target.getBoundingClientRect();
    return clientX < rect.left + rect.width / 2 ? 'before' : 'after';
  };

  const dropClass = dropSide === 'before' ? 'drop-indicator-before' : dropSide === 'after' ? 'drop-indicator-after' : '';

  return (
    <span
      ref={groupRef}
      role="presentation"
      data-drop-blocked={dropBlocked || undefined}
      data-import-week-chip={week}
      className={`chip-group import-week-chip-group ${selected ? 'active' : ''} ${!menu ? 'chip-group-lone' : ''} ${dragging ? 'dragging' : ''} ${dropClass} ptl-chip-group ptl-week-chip-group ${selected ? 'ptl-chip-active' : ''}`.trim()}
    >
      <Button
        ref={chipRef}
        presentation="plain"
        role="tab"
        aria-selected={selected}
        draggable={!locked}
        className={`filter-chip import-week-chip ${selected ? 'active' : ''} ptl-chip ${selected ? 'ptl-chip-active' : ''}`}
        onClick={() => {
          if (suppressClick.current) {
            suppressClick.current = false;
            return;
          }
          onSelect();
        }}
        onDragStart={event => {
          if (locked) {
            event.preventDefault();
            return;
          }
          nativeDrag.current = true;
          event.dataTransfer.effectAllowed = 'move';
          // Without this the ghost is the label alone, a half pill on the active week; drag the whole chip.
          const group = groupRef.current;
          if (group) {
            const box = group.getBoundingClientRect();
            event.dataTransfer.setDragImage(group, event.clientX - box.left, event.clientY - box.top);
          }
          onDragStart();
        }}
        onDragOver={event => {
          // Leaving the default alone shows the not-allowed cursor over a week that cannot take the drop.
          if (!dropBlocked) event.preventDefault();
          const side = calcSide(event.clientX, event.currentTarget);
          onDragOver(week, side);
        }}
        onDrop={event => {
          event.preventDefault();
          const side = calcSide(event.clientX, event.currentTarget);
          onDrop(week, side);
        }}
        onDragEnd={() => {
          // A drop has already been handled by the chip it landed on; this only tidies up.
          clearPointer();
          nativeDrag.current = false;
          suppressClick.current = false;
          onDragCancel();
        }}
        onPointerDown={event => {
          if (locked || (event.pointerType === 'mouse' && event.button !== 0)) return;
          const current = {
            id: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            armed: false,
            moved: false,
            timer: undefined as number | undefined,
            // The chip keeps its own horizontal gestures (touch-action: pan-y) so a long press can
            // drag it; until it does, a sideways move scrolls the week strip by hand instead.
            scroller: chipRef.current?.closest<HTMLElement>('.filter-chips') ?? null,
            scrollStart: chipRef.current?.closest<HTMLElement>('.filter-chips')?.scrollLeft ?? 0,
            scrolling: false
          };
          current.timer = window.setTimeout(() => {
            if (pointer.current?.id !== current.id || current.moved) return;
            current.armed = true;
            onDragStart();
            try {
              chipRef.current?.setPointerCapture(event.pointerId);
            } catch {
              /* synthetic pointer */
            }
          }, 240);
          pointer.current = current;
        }}
        onPointerMove={event => {
          const current = pointer.current;
          if (!current || current.id !== event.pointerId) return;
          const dx = event.clientX - current.startX;
          const dy = event.clientY - current.startY;
          if (!current.armed) {
            if (current.scrolling && current.scroller) {
              current.scroller.scrollLeft = current.scrollStart - dx;
              return;
            }
            if (Math.max(Math.abs(dx), Math.abs(dy)) > 8) {
              current.moved = true;
              if (current.timer != null) window.clearTimeout(current.timer);
              if (Math.abs(dy) >= Math.abs(dx) || event.pointerType === 'mouse') clearPointer();
              else current.scrolling = true;
            }
            return;
          }
          event.preventDefault();
          const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-import-week-chip]');
          if (target?.dataset.importWeekChip) {
            const side = calcSide(event.clientX, target);
            onDragOver(Number(target.dataset.importWeekChip), side);
          }
        }}
        onPointerUp={event => {
          const current = pointer.current;
          if (!current || current.id !== event.pointerId) return;
          if (current.scrolling) suppressClick.current = true;
          if (current.armed) {
            const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-import-week-chip]');
            // A slow press that never left its own chip is still a press, so the click selects it.
            if (target?.dataset.importWeekChip === String(week)) {
              clearPointer();
              onDragCancel();
              return;
            }
            suppressClick.current = true;
            if (target?.dataset.importWeekChip) {
              const side = calcSide(event.clientX, target);
              onDrop(Number(target.dataset.importWeekChip), side);
            } else {
              onDrop();
            }
          }
          clearPointer();
        }}
        onPointerCancel={() => {
          const armed = pointer.current?.armed;
          clearPointer();
          if (armed && !nativeDrag.current) onDragCancel();
        }}
      >
        {locked && <Lock size={12} aria-hidden="true" />}
        Week {week}{lockReason && <span className="sr-only"> ({lockReason})</span>}
      </Button>
      {menu}
    </span>
  );
}
