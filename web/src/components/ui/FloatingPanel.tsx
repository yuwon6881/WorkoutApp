import { useLayoutEffect, type CSSProperties, type HTMLAttributes, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { panelLeavesWithMotion } from './modalExit';
import { PickerSheetBackdrop } from './PickerSheetBackdrop';
import { usePanelHighlight } from './usePanelHighlight';
import { useScrollEdges } from './useScrollEdges';
import { useSheetDrag } from './useSheetDrag';
import './FloatingPanel.css';

type PanelAttributes = Pick<HTMLAttributes<HTMLDivElement>,
  'id' | 'role' | 'tabIndex' | 'className' | 'aria-label' | 'aria-multiselectable' | 'aria-activedescendant'>;

/// The shell every dropdown and menu shares: a rounded frame floating by its trigger, or a bottom
/// sheet on a phone that drags away like a dialog. The frame clips and its content scrolls inside
/// it, so neither a scrollbar nor a half-scrolled row ever reaches the rounded corners.
export function FloatingPanel({ panelRef, scrollRef, portalTarget, sheet, style, title, onClose, className = '', children, ...attributes }: PanelAttributes & {
  panelRef: RefObject<HTMLDivElement | null>;
  scrollRef: RefObject<HTMLDivElement | null>;
  portalTarget: HTMLElement;
  sheet: boolean;
  /** Where the trigger puts the panel; a sheet sits on the bottom edge and ignores it. */
  style: CSSProperties | null;
  /** Names the sheet, which covers the control it belongs to. */
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useScrollEdges(scrollRef);
  const highlight = usePanelHighlight(scrollRef, attributes['aria-activedescendant']);
  const drag = useSheetDrag(panelRef, onClose);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    return () => panelLeavesWithMotion(panel);
  }, [panelRef]);

  // React hands a portal's events to the dialog that rendered it, whose own sheet must stay put
  // while this one is dragged.
  const own = (handle: (event: ReactPointerEvent<HTMLElement>) => void) => (event: ReactPointerEvent<HTMLElement>) => {
    if (!sheet) return;
    event.stopPropagation();
    handle(event);
  };

  return createPortal(<>
    {sheet && <PickerSheetBackdrop onClose={onClose} />}
    <div
      ref={panelRef}
      {...attributes}
      className={['floating-panel', sheet && 'picker-sheet', className].filter(Boolean).join(' ')}
      style={sheet ? undefined : style ?? { visibility: 'hidden' }}
      onPointerDown={own(drag.onPointerDown)}
      onPointerMove={own(drag.onPointerMove)}
      onPointerUp={own(drag.onPointerUp)}
      onPointerCancel={own(drag.onPointerCancel)}
    >
      {sheet && <div className="picker-sheet-head" data-sheet-handle="" aria-hidden="true">{title}</div>}
      <div ref={scrollRef} className="floating-panel-scroll">
        {children}
        <span ref={highlight} className="floating-panel-highlight" aria-hidden="true" />
      </div>
    </div>
  </>, portalTarget);
}
