import type { ReactNode } from 'react';
import { slotItemName, slotItemSummary, slotKindLabel, type SlotItem } from '../lib/activeSlot';
import './ActiveSlotEmpty.css';

/// The active slot while nothing holds it: a quiet card of words. With a workout to show, the only one
/// saved or the one being carried over, it is set in that workout's name and size the way the active
/// card will be, so dropping it only settles what is already there. It turns into a drop target only
/// while a card is in the air, and keeps its size then, so nothing on the page moves under the pointer.
export function ActiveSlotEmpty({ title, help, offered = null, carried = null, over = false, action }: {
  title: string;
  help: ReactNode;
  /** The only workout or program saved, ready to be made active. */
  offered?: SlotItem | null;
  /** The library card being dragged, wherever on the page it is. */
  carried?: SlotItem | null;
  /** That card is over the slot. */
  over?: boolean;
  action?: ReactNode;
}) {
  const shown = carried ?? offered;
  return <section className={['panel active-slot-zone active-slot-empty', carried && 'is-target', over && 'slot-zone-over'].filter(Boolean).join(' ')}
    data-slot-zone="active" aria-label="Active plan">
    <div className="active-slot-empty-copy">
      {!offered && <div className="active-slot-resting">
        <h3>{title}</h3>
        <p>{help}</p>
      </div>}
      {shown && <div className="active-slot-preview">
        {/* The state is the heading, not the name: this workout is not the active plan yet. */}
        <h3>{over ? 'Let go to make it active' : carried ? 'Drop it here' : title}</h3>
        <strong className="active-slot-name">{slotItemName(shown)}</strong>
        <p>{slotKindLabel(shown.kind)} · {slotItemSummary(shown)}</p>
      </div>}
    </div>
    {action && <div className="active-slot-empty-actions">{action}</div>}
  </section>;
}
