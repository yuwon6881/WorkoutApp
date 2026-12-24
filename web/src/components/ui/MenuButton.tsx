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
import { createPortal } from 'react-dom';
import { ChevronDown, MoreVertical } from 'lucide-react';
import { Button, type ButtonVariant } from './Button';
import { useAnchoredLayer } from './useAnchoredLayer';
import { usePickerSheet } from './usePickerSheet';
import { PickerSheetBackdrop } from './PickerSheetBackdrop';
import './MenuButton.css';

const MenuCloseContext = createContext<() => void>(() => {});

/// One overflow menu for the whole app. Actions that would otherwise crowd a toolbar live behind a
/// single trigger, so a row keeps its primary action visible and everything else one click away.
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
  portal = true,
  offset = 4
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
  portal?: boolean;
  /// Distance between the trigger and the menu, for a trigger sitting beside a taller control.
  offset?: number;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const sheet = usePickerSheet(open, () => setOpen(false));
  // A phone sheet is always portaled so no scroller or card can clip it.
  const portaled = portal || sheet;
  const { portalTarget, style } = useAnchoredLayer({
    open: open && portaled,
    triggerRef,
    layerRef: menuRef,
    align,
    minWidth: 210,
    maxWidth: 280,
    // Tall enough for a full action menu with its settings group; the viewport still caps it.
    maxHeight: 480,
    offset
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
      } else if (event.key === 'Tab') {
        close(true);
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        const options = items();
        if (!options.length) return;
        event.preventDefault();
        const current = options.findIndex(item => item === document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
          : event.key === 'ArrowDown' ? (current + 1) % options.length
          : (current <= 0 ? options.length : current) - 1;
        options[next].focus();
      }
    };
    if (!sheet) document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(focusFirst);
      if (!sheet) document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [close, open, sheet]);

  return <div className={`ui-menu ${align === 'start' ? 'ui-menu-start' : ''}`.trim()} ref={wrapRef}>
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
      onClick={() => setOpen(value => !value)}
      onKeyDown={event => {
        if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          event.preventDefault();
          setOpen(true);
        }
      }}
    >
      {icon ?? (text ? null : <MoreVertical size={16} />)}
      {text}
      {text && <ChevronDown size={15} />}
    </Button>
    {open && !portaled && (
      <div
        ref={menuRef}
        id={menuId}
        role="menu"
        aria-label={label}
        className={`ui-menu-dropdown ${menuClassName}`.trim()}
      >
        <MenuCloseContext.Provider value={close}>{children}</MenuCloseContext.Provider>
      </div>
    )}
    {open && portaled && portalTarget && sheet && createPortal(<PickerSheetBackdrop onClose={() => setOpen(false)} />, portalTarget)}
    {open && portaled && portalTarget && createPortal(
      <div
        ref={menuRef}
        id={menuId}
        role="menu"
        aria-label={label}
        style={sheet ? undefined : style ?? { visibility: 'hidden' }}
        className={`ui-menu-dropdown ${sheet ? 'picker-sheet' : ''} ${menuClassName}`.trim()}
      >
        <MenuCloseContext.Provider value={close}>{children}</MenuCloseContext.Provider>
      </div>,
      portalTarget
    )}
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
    onClick={() => {
      close();
      onClick();
    }}
  >
    {children}
    {hint && <span className="ui-menu-item-hint">{hint}</span>}
  </Button>;
}
