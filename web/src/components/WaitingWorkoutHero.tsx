import type { FinishSync } from '../lib/backgroundSyncRetry';
import { HeroStatusCard } from './HeroStatusCard';

/** A workout finished on this device: what became of its finish, and the ways into it. */
export interface WaitingWorkout {
  name: string;
  sync: FinishSync | null;
  onView: () => void;
  /** Opens the workout again, for a finish the server refused. */
  onReview: () => void;
}

/// One line says where the finish stands: it syncs by itself, so only a refusal asks for anything.
export function WaitingWorkoutHero({ waiting }: { waiting: WaitingWorkout }) {
  const { name, sync, onView, onReview } = waiting;
  const refused = sync?.kind === 'failed';
  const standing = !sync ? 'Syncing…' : sync.kind === 'retrying' ? 'Trying to sync again.' : 'Syncs when you’re back online.';
  return (
    <HeroStatusCard
      ariaLabel="Finished workout"
      variant="is-finished"
      statusClass="finished-pill"
      statusLabel="Finished"
      title={name}
      description={refused ? sync.message : `Saved here. ${standing}`}
      actionLabel={refused ? 'Open workout' : 'View summary'}
      actionVariant={refused ? 'primary' : 'secondary'}
      onAction={refused ? onReview : onView}
    />
  );
}
