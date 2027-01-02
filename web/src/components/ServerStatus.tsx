import type { ComponentProps } from 'react';
import type { AppUpdate } from '../app/useAppUpdate';
import { useQueueStatus } from '../app/useQueueStatus';
import { useSaveIndicator } from '../app/useSaveIndicator';
import type { SaveQueue } from '../lib/queue';
import { useServerUpdating } from '../lib/viewReadScope';
import { AppUpdateButton } from './AppUpdateButton';
import { OfflineStatus } from './OfflineStatus';
import { SaveStatus } from './SaveStatus';
import { LiftLoader } from './ui/LiftLoader';

/// The top bar's one word about the server, in a fixed slot: it fades in and out without moving
/// anything around it. No connection comes first, then a save that needs saying, then that the page
/// shows a saved copy the server has yet to answer for. With none of those to say, a waiting version
/// of the app is offered in the same place, so the two never stand side by side on a narrow phone.
export function ServerStatus({ offline, onRetry, saveState, update }: {
  offline: boolean;
  onRetry: () => Promise<void>;
  saveState: string | null;
  update: AppUpdate | null;
}) {
  const updating = useServerUpdating();
  const speaks = Boolean(offline || saveState || updating);
  return <>
    <span className={`device-status save-indicator ${speaks ? 'visible' : ''}`.trim()} role="status">
      {offline ? <OfflineStatus onRetry={onRetry} />
        : saveState ? <SaveStatus state={saveState} />
          : updating ? <><LiftLoader size="sm" /> Updating</>
            : update && <span className="sr-only">{update.applying ? 'Updating the app' : 'App update ready'}</span>}
    </span>
    {update && !speaks && <AppUpdateButton update={update} />}
  </>;
}

/// The same, following the save queue by itself, so a save redraws this word and not the app around it.
export function ShellServerStatus({ queue, ...shown }: { queue: SaveQueue } & Omit<ComponentProps<typeof ServerStatus>, 'saveState'>) {
  const status = useQueueStatus(queue);
  // Offline takes the save status's place: nothing is being saved meanwhile.
  return <ServerStatus {...shown} saveState={useSaveIndicator(status) === 'hidden' ? null : status.state} />;
}
