import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { revealInList } from '../../lib/revealInList';
import { createTypeahead, isTypedKey, typeaheadMatch } from '../../lib/typeahead';
import { useAnchoredLayer } from './useAnchoredLayer';
import { usePickerSheet } from './usePickerSheet';

const PAGE = 8;

/// Opening, placing and keyboard behaviour of a dropdown's list, shared by the single and the
/// multiple choice (Select.tsx). Focus moves into the open list, so a screen reader follows the row
/// being pointed at, and returns to the trigger when the list closes.
export function useListbox({ labels, selectedIndex, disabled, maxHeight, onChoose }: {
  labels: readonly string[];
  /** The row the list opens on: the one in use, or the first of several. */
  selectedIndex: number;
  disabled: boolean;
  maxHeight: number;
  /** Returns whether the choice is complete, which closes the list. */
  onChoose: (index: number) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Set when the list itself moved to a row; a row under the pointer never scrolls the list. */
  const reveal = useRef<'center' | 'nearest' | null>(null);
  const typed = useRef(createTypeahead());
  const id = useId();

  const sheet = usePickerSheet(open, () => close());
  const { portalTarget, style } = useAnchoredLayer({
    open,
    sheet,
    triggerRef,
    layerRef: panelRef,
    matchTriggerWidth: true,
    minWidth: 140,
    maxWidth: 320,
    maxHeight,
    offset: 6,
    dependencies: [labels.length]
  });
  const placed = Boolean(portalTarget) && (sheet || style?.visibility !== 'hidden');

  const show = (viaKeyboard: boolean) => {
    typed.current.clear();
    reveal.current = 'center';
    setHighlighted(selectedIndex >= 0 ? selectedIndex : viaKeyboard ? 0 : -1);
    setOpen(true);
  };

  const close = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const choose = (index: number) => {
    if (index < 0 || index >= labels.length) return;
    if (onChoose(index)) close();
  };

  useLayoutEffect(() => {
    const block = reveal.current;
    if (!open || !placed || !block || !scrollRef.current) return;
    reveal.current = null;
    const row = scrollRef.current.querySelectorAll<HTMLElement>('[role=option]')[highlighted];
    if (row) revealInList(scrollRef.current, row, block);
  }, [open, placed, highlighted]);

  useEffect(() => {
    if (open && placed) panelRef.current?.focus({ preventScroll: true });
  }, [open, placed]);

  useEffect(() => {
    if (!open || sheet) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!containerRef.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, sheet]);

  const typeTo = (key: string, from: number) => {
    const match = typeaheadMatch(labels, typed.current.push(key), from);
    if (match >= 0) { reveal.current = 'nearest'; setHighlighted(match); }
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') show(true);
      else if (isTypedKey(event) && event.key !== ' ') { show(true); typeTo(event.key, selectedIndex); }
      else return;
      event.preventDefault();
      return;
    }
    if (event.key === 'Tab') { close(); return; }
    const last = labels.length - 1;
    const to: Record<string, number> = {
      ArrowDown: highlighted >= last ? 0 : highlighted + 1,
      ArrowUp: highlighted <= 0 ? last : highlighted - 1,
      PageDown: Math.min(last, highlighted + PAGE),
      PageUp: Math.max(0, highlighted - PAGE),
      Home: 0,
      End: last
    };
    if (event.key in to) { reveal.current = 'nearest'; setHighlighted(to[event.key]); }
    else if (event.key === 'Escape') close();
    else if (event.key === 'Enter' || (event.key === ' ' && !typed.current.typing())) choose(highlighted);
    else if (isTypedKey(event)) typeTo(event.key, highlighted);
    else return;
    // The dialog or workout behind the list must not act on the same key.
    event.preventDefault();
    event.stopPropagation();
  };

  return {
    open, sheet, highlighted, containerRef, triggerRef, close, onKeyDown,
    triggerProps: {
      'aria-haspopup': 'listbox' as const,
      'aria-expanded': open,
      'aria-controls': open ? `${id}-list` : undefined,
      onClick: (event: ReactMouseEvent) => (open ? close() : show(event.detail === 0))
    },
    panelProps: {
      id: `${id}-list`,
      role: 'listbox',
      tabIndex: -1,
      'aria-activedescendant': highlighted >= 0 ? `${id}-option-${highlighted}` : undefined,
      panelRef, scrollRef, sheet, style, portalTarget, onClose: close
    },
    rowProps: (index: number) => ({
      id: `${id}-option-${index}`,
      onPointerMove: (event: ReactPointerEvent) => { if (event.pointerType === 'mouse' && index !== highlighted) setHighlighted(index); },
      onClick: () => choose(index)
    }),
    id
  };
}
