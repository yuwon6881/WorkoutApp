import { useId, type ReactNode } from 'react';
import { Button } from './ui/Button';
import './PickRow.css';

/// One exercise in a chooser (swap, add, link a superset): the muscle, the name, one line of facts,
/// and a mark for what choosing does. The whole row is the control, so there is one large target
/// instead of a small button at the end of a card. The list around it is a `.pick-list`, whose gutter
/// lets the hover shape breathe while the content stays on the dialog's own edges.
export function PickRow({ label, name, thumb, children, mark, state, disabled = false, onPick }: {
  /** What choosing it does, such as "Swap Hack squat". */
  label: string;
  name: string;
  thumb: ReactNode;
  /** One line under the name. */
  children?: ReactNode;
  mark: ReactNode;
  /** `added` was picked during this visit; `current` is the one being replaced. Neither can be picked. */
  state?: 'added' | 'current';
  disabled?: boolean;
  onPick?: () => void;
}) {
  const factsId = useId();
  return (
    <Button presentation="plain" className={['pick-row', state && `is-${state}`].filter(Boolean).join(' ')}
      aria-label={label} aria-describedby={children ? factsId : undefined} disabled={disabled || !!state} onClick={onPick}>
      <span className="pick-row-thumb">{thumb}</span>
      <span className="pick-row-copy">
        <span className="pick-row-name" title={name}>{name}</span>
        {children && <span className="pick-row-facts" id={factsId}>{children}</span>}
      </span>
      <span className="pick-row-mark" aria-hidden="true">{mark}</span>
    </Button>
  );
}
