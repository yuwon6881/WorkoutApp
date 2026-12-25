import { useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { Button } from './Button';
import { FloatingPanel } from './FloatingPanel';
import { useListbox } from './useListbox';
import './Select.css';

export type SelectOption<T extends string | number> = {
  value: T;
  label: string;
  /** A small picture before the label: a set type's badge, a muscle's figure. */
  icon?: ReactNode;
  /** Heading the option sits under; neighbours sharing one form a section. */
  group?: string;
};

const LIST_HEIGHT = 400;

type Listbox = ReturnType<typeof useListbox>;

type CommonProps = {
  name?: string;
  label?: string;
  ariaLabel?: string;
  title?: string;
  icon?: ReactNode;
  className?: string;
  disabled?: boolean;
  /** Names the list where it covers its trigger, on a phone; the control's own label otherwise. */
  sheetTitle?: string;
  /** Trigger text while nothing is chosen. It is not an option, so the list never offers it. */
  placeholder?: string;
};

function controlNameOf(name: string | undefined, label: string, id: string) {
  return name ?? (label ? label.toLowerCase().replace(/[^a-z0-9]+/g, '-') : id);
}

const longestOf = (labels: readonly string[]) => labels.reduce((longest, label) => (label.length > longest.length ? label : longest), '');

function SelectTrigger({ list, accessibleLabel, title, icon, disabled, text, isPlaceholder, describe, sizer }: {
  list: Listbox;
  accessibleLabel: string;
  title?: string;
  icon?: ReactNode;
  disabled: boolean;
  text: ReactNode;
  isPlaceholder: boolean;
  /** Reads the value out after the control's name; off when the name already says it. */
  describe: boolean;
  /** The longest text the trigger can hold, so choosing another value never changes its width. */
  sizer?: string;
}) {
  const valueId = `${list.id}-value`;
  // Another value slides into the field (motion.css); the one it opened with is simply there.
  const [shown, setShown] = useState(text);
  const [changed, setChanged] = useState(false);
  if (typeof text === 'string' && text !== shown) { setShown(text); setChanged(true); }
  return <Button
    ref={list.triggerRef}
    presentation="plain"
    title={title}
    aria-label={accessibleLabel}
    aria-describedby={describe ? valueId : undefined}
    className={`custom-select-trigger ${list.open ? 'active' : ''}`}
    disabled={disabled}
    {...list.triggerProps}
  >
    <span className="custom-select-content">
      {icon && <span className="custom-select-icon" aria-hidden="true">{icon}</span>}
      <span key={typeof text === 'string' ? text : undefined} id={valueId} data-sizer={sizer}
        className={['custom-select-text', isPlaceholder && 'placeholder', changed && 'value-arrives'].filter(Boolean).join(' ')}>{text}</span>
    </span>
    <ChevronDown size={16} className={`custom-select-chevron ${list.open ? 'rotated' : ''}`} aria-hidden="true" />
  </Button>;
}

/// The open list. Options that share a `group` sit under its heading.
function SelectList<T extends string | number>({ list, options, isSelected, label, sheetTitle, multiple }: {
  list: Listbox;
  options: SelectOption<T>[];
  isSelected: (option: SelectOption<T>) => boolean;
  label: string;
  sheetTitle?: string;
  multiple: boolean;
}) {
  const { portalTarget, ...panel } = list.panelProps;
  if (!list.open || !portalTarget) return null;

  const row = (option: SelectOption<T>, index: number) => {
    const selected = isSelected(option);
    return <div
      key={String(option.value)}
      role="option"
      aria-selected={selected}
      className={['custom-select-item', selected && 'selected', index === list.highlighted && 'highlighted'].filter(Boolean).join(' ')}
      {...list.rowProps(index)}
    >
      {multiple && <span className="custom-select-box" aria-hidden="true">{selected && <Check size={13} strokeWidth={3} />}</span>}
      {option.icon && <span className="custom-select-item-icon" aria-hidden="true">{option.icon}</span>}
      <span className="custom-select-label">{option.label}</span>
      {selected && !multiple && <Check size={12} strokeWidth={3.4} className="custom-select-check" aria-hidden="true" />}
    </div>;
  };

  const sections: { group?: string; rows: ReactNode[] }[] = [];
  options.forEach((option, index) => {
    if (!sections.length || sections[sections.length - 1].group !== option.group) sections.push({ group: option.group, rows: [] });
    sections[sections.length - 1].rows.push(row(option, index));
  });

  return <FloatingPanel {...panel} portalTarget={portalTarget} title={sheetTitle ?? label} className="custom-select-dropdown"
    aria-label={label} aria-multiselectable={multiple || undefined}>
    {sections.map(section => section.group
      ? <div key={section.group} role="group" aria-label={section.group} className="custom-select-group">
        <div className="custom-select-heading" aria-hidden="true">{section.group}</div>
        {section.rows}
      </div>
      : section.rows)}
  </FloatingPanel>;
}

export function Select<T extends string | number>({
  name, label, ariaLabel, title, icon, value, onChange, options, className = '', disabled = false,
  displayLabel, placeholder, sheetTitle, maxListHeight = LIST_HEIGHT
}: CommonProps & {
  value: T;
  onChange: (val: T) => void;
  options: SelectOption<T>[];
  /** Trigger text when it should say more than the option does, such as "Warm-up 2". */
  displayLabel?: ReactNode;
  maxListHeight?: number;
}) {
  const accessibleLabel = label ?? ariaLabel ?? '';
  const labels = options.map(option => option.label);
  const selectedIndex = options.findIndex(option => option.value === value);
  const list = useListbox({
    labels, selectedIndex, disabled, maxHeight: maxListHeight,
    onChoose: index => { onChange(options[index].value); return true; }
  });
  const chosen = options[selectedIndex] ?? (placeholder ? undefined : options[0]);

  return <div ref={list.containerRef} className={`custom-select-wrap ${className}`.trim()} onKeyDown={list.onKeyDown}>
    {/* A mirror of the value for form semantics, not a second control: the trigger below is the
        one thing that carries this field's accessible name, so a screen reader is offered one
        control rather than two identically named ones. */}
    <select
      name={controlNameOf(name, accessibleLabel, list.id)}
      aria-hidden="true"
      value={String(value)}
      disabled={disabled}
      onChange={event => {
        const matched = options.find(option => String(option.value) === event.target.value);
        if (matched) onChange(matched.value);
      }}
      className="sr-only"
      tabIndex={-1}
    >
      {placeholder && <option value="" />}
      {options.map(option => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
    </select>
    <SelectTrigger list={list} accessibleLabel={accessibleLabel} title={title} icon={icon} disabled={disabled}
      text={displayLabel ?? chosen?.label ?? placeholder} isPlaceholder={!displayLabel && !chosen}
      describe={displayLabel === undefined} sizer={displayLabel === undefined ? longestOf(labels) : undefined} />
    <SelectList list={list} options={options} isSelected={option => option.value === value}
      label={accessibleLabel} sheetTitle={sheetTitle} multiple={false} />
  </div>;
}

export function MultiSelect<T extends string>({
  name, label, ariaLabel, title, icon, values, onChange, options, placeholder = 'None', className = '',
  disabled = false, sheetTitle
}: CommonProps & {
  values: T[];
  onChange: (vals: T[]) => void;
  options: SelectOption<T>[];
}) {
  const accessibleLabel = label ?? ariaLabel ?? '';
  const chosen = new Set(values);
  const list = useListbox({
    labels: options.map(option => option.label),
    selectedIndex: options.findIndex(option => chosen.has(option.value)),
    disabled,
    maxHeight: LIST_HEIGHT,
    onChoose: index => {
      const next = new Set(chosen);
      if (!next.delete(options[index].value)) next.add(options[index].value);
      // Kept in the list's order, however they were picked.
      onChange(options.map(option => option.value).filter(value => next.has(value)));
      return false;
    }
  });
  const summary = options.filter(option => chosen.has(option.value)).map(option => option.label).join(', ');

  return <div ref={list.containerRef} className={`custom-select-wrap ${className}`.trim()} onKeyDown={list.onKeyDown}>
    <input type="hidden" name={controlNameOf(name, accessibleLabel, list.id)} value={values.join(',')} disabled={disabled} />
    <SelectTrigger list={list} accessibleLabel={accessibleLabel} title={title ?? (summary || undefined)} icon={icon}
      disabled={disabled} text={summary || placeholder} isPlaceholder={!summary} describe />
    <SelectList list={list} options={options} isSelected={option => chosen.has(option.value)}
      label={accessibleLabel} sheetTitle={sheetTitle} multiple />
  </div>;
}
