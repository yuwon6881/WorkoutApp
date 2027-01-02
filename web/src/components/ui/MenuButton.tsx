import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { ChevronDown, MoreVertical } from 'lucide-react';
import { createTypeahead, isTypedKey, typeaheadMatch } from '../../lib/typeahead';
import { Button, type ButtonVariant } from './Button';
import { FloatingPanel } from './FloatingPanel';
import { useAnchoredLayer } from './useAnchoredLayer';
import { usePickerSheet } from './usePickerSheet';
import './MenuButton.css';

const MenuCloseContext = createContext<() => void>(() => {});

/// One overflow menu for the whole app. Actions that would otherwise crowd a toolbar live behind a
/// single trigger, so a row keeps its primary action visible and everything else one click away.
/// It floats in a portal, so no scroller or card can clip it.
export function MenuButton({
  label,
  children,
  icon,
  triggerClassName = '',
  menuClassName = '',
  align = 'end',
  disabled = false,
  text,
  variant = 'secondary',
  onOpen
}: {
  label: string;
  children: ReactNode;
  icon?: ReactNode;
  triggerClassName?: string;
  menuClassName?: string;
  align?: 'start' | 'end';
  disabled?: boolean;
  text?: string;
  variant?: ButtonVariant;
  /** Runs as the menu opens, for a read that one of its actions is about to need. */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const typed = useRef(createTypeahead());
  const menuId = useId();

  const sheet = usePickerSheet(open, () => setOpen(false));
  const { portalTarget, style } = useAnchoredLayer({
    open,
    sheet,
    triggerRef,
    layerRef: menuRef,
    align,
    minWidth: 210,
    maxWidth: 300,
    // Tall enough for a full action menu with its settings group; the viewport still caps it.
    maxHeight: 480,
    offset: 6
  });

  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!wrapRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const items = () => [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    const focusFirst = requestAnimationFrame(() => items()[0]?.focus({ preventScroll: true }));
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }
      if (event.key === 'Tab') { close(true); return; }
      const options = items();
      if (!options.length) return;
      const current = options.findIndex(item => item === document.activeElement);
      let next: number;
      if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = options.length - 1;
      else if (event.key === 'ArrowDown') next = (current + 1) % options.length;
      else if (event.key === 'ArrowUp') next = (current <= 0 ? options.length : current) - 1;
      else if (isTypedKey(event) && event.key !== ' ') {
        next = typeaheadMatch(options.map(item => item.textContent ?? ''), typed.current.push(event.key), current);
        if (next < 0) return;
      } else return;
      event.preventDefault();
      options[next].focus();
    };
    if (!sheet) document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(focusFirst);
      if (!sheet) document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [close, open, sheet]);

  return <div className="ui-menu" ref={wrapRef}>
    <Button
      ref={triggerRef}
      presentation={text ? 'control' : 'plain'}
      variant={variant}
      className={text ? triggerClassName : `ui-menu-trigger ${triggerClassName}`.trim()}
      aria-label={text ? undefined : label}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? menuId : undefined}
      disabled={disabled}
      onClick={() => { typed.current.clear(); if (!open) onOpen?.(); setOpen(!open); }}
      onKeyDown={event => {
        if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault();
          typed.current.clear();
          onOpen?.();
          setOpen(true);
        }
      }}
    >
      {icon ?? (text ? null : <MoreVertical size={16} />)}
      {text}
      {text && <ChevronDown size={15} className="ui-menu-trigger-caret" />}
    </Button>
    {open && portalTarget && <FloatingPanel
      panelRef={menuRef}
      scrollRef={scrollRef}
      portalTarget={portalTarget}
      sheet={sheet}
      style={style}
      title={label}
      onClose={() => setOpen(false)}
      id={menuId}
      role="menu"
      aria-label={label}
      className={`ui-menu-dropdown ${menuClassName}`.trim()}
    >
      <MenuCloseContext.Provider value={close}>{children}</MenuCloseContext.Provider>
    </FloatingPanel>}
  </div>;
}

export function MenuItem({
  children,
  onClick,
  disabled = false,
  hint,
  destructive = false
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  /** A few words under the action, such as why it cannot be used yet. */
  hint?: string;
  destructive?: boolean;
}) {
  const close = useContext(MenuCloseContext);
  return <Button
    presentation="plain"
    role="menuitem"
    tabIndex={-1}
    className={`ui-menu-item ${destructive ? 'ui-menu-item-destructive' : ''}`.trim()}
    disabled={disabled}
    // The pointer and the arrow keys move one highlight, never two.
    onPointerMove={event => {
      if (event.pointerType === 'mouse' && document.activeElement !== event.currentTarget) event.currentTarget.focus({ preventScroll: true });
    }}
    onClick={() => {
      close();
      onClick();
    }}
  >
    {children}
    {hint && <span className="ui-menu-item-hint">{hint}</span>}
  </Button>;
}
