import { useServerUpdating } from '../lib/viewReadScope';
import { OfflineStatus } from './OfflineStatus';
import { SaveStatus } from './SaveStatus';
import { LiftLoader } from './ui/LiftLoader';

/// The top bar's one word about the server, in a fixed slot: it fades in and out without moving
/// anything around it. No connection comes first, then a save that needs saying, then that the page
/// shows a saved copy the server has yet to answer for.
export function ServerStatus({ offline, onRetry, saveState }: { offline: boolean; onRetry: () => Promise<void>; saveState: string | null }) {
  const updating = useServerUpdating();
  return (
    <span className={`device-status save-indicator ${offline || saveState || updating ? 'visible' : ''}`.trim()} role="status">
      {offline ? <OfflineStatus onRetry={onRetry} />
        : saveState ? <SaveStatus state={saveState} />
          : updating && <><LiftLoader size="sm" /> Updating</>}
    </span>
  );
}
