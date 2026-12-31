import { useServerUpdating } from '../../lib/viewReadScope';
import './UpdatingLine.css';

/// A line running along the top edge of a card whose figures are a saved copy the server has yet to
/// answer for. It lies over the card's edge, so nothing moves as it comes and goes; the word for it is
/// in the top bar (ServerStatus.tsx). The card is positioned, and lends the line its corners.
export function UpdatingLine() {
  return useServerUpdating() ? <span className="updating-line" aria-hidden="true" /> : null;
}
