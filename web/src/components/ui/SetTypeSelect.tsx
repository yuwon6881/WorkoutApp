import { Select, type SelectOption } from './Select';
import type { SetType } from '../../lib/setTypes';
import { setTypeOptions } from '../../lib/setTypes';
import './SetTypeSelect.css';

const SHORT_LABELS: Record<SetType, string> = {
  normal: 'Set',
  warmup: 'Warm-up',
  dropset: 'Drop set',
  amrap: 'AMRAP',
  myoreps: 'Myo-reps',
  partials: 'Partial',
  lengthenedPartials: 'Lengthened',
  integratedPartials: 'Integrated',
  pause: 'Pause',
  tempo: 'Tempo'
};

// The active workout's narrow column: the count alone for a straight set, a letter for the rest.
const COMPACT_PREFIXES: Record<SetType, string> = {
  normal: '',
  warmup: 'W',
  dropset: 'D',
  amrap: 'F',
  myoreps: 'M',
  partials: 'P',
  lengthenedPartials: 'L',
  integratedPartials: 'I',
  pause: 'Pa',
  tempo: 'T'
};

const isTechnique = (type: SetType) => type !== 'normal' && type !== 'warmup';

/// The list teaches the row's letters: each type wears the mark it will put on the set.
const options: SelectOption<SetType>[] = setTypeOptions.map(({ value, label }) => {
  const type = value as SetType;
  return {
    value: type,
    label,
    icon: <span className={`set-type-mark set-type-${type}`}>{COMPACT_PREFIXES[type] || '1'}</span>,
    group: isTechnique(type) ? 'Techniques' : undefined
  };
});

/// Tall enough for every type at once, so the list only scrolls where the window is short.
const EVERY_TYPE_HEIGHT = 470;

/// A set's label and its type in one control: the trigger reads "Set 2" or "Warm-up 1", and
/// opening it changes the type. Every type has the same width and shape; only the tint differs,
/// so a warm-up lines up with the working sets beneath it.
export function SetTypeSelect({
  type,
  number,
  ariaLabel,
  name,
  onChange,
  types,
  compact = false
}: {
  type: SetType;
  number: number;
  ariaLabel: string;
  name?: string;
  onChange: (type: SetType) => void;
  /** The types offered; every one of them unless the caller has fewer. */
  types?: SetType[];
  /** A short "W1"/"M3" trigger for a set row; the menu still names each type in full. */
  compact?: boolean;
}) {
  return (
    <Select
      name={name}
      ariaLabel={`${ariaLabel}: ${SHORT_LABELS[type]} ${number}`}
      sheetTitle="Set type"
      className={`set-type-select set-type-${type} ${compact ? 'set-type-compact' : ''}`.trim()}
      value={type}
      options={types ? options.filter(option => types.includes(option.value)) : options}
      maxListHeight={EVERY_TYPE_HEIGHT}
      displayLabel={
        compact ? (
          `${COMPACT_PREFIXES[type]}${number}`
        ) : (
          <>
            <span className="set-type-badge">{number}</span>
            <span className="set-type-label">{SHORT_LABELS[type]}</span>
          </>
        )
      }
      onChange={onChange}
    />
  );
}
