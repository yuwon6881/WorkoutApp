import { useContext, useEffect, useState } from 'react';
import type { GymsView } from '../types';
import { api } from '../lib/api';
import { GymAvailabilityContext } from '../lib/gymAvailability';
import { CardFeedback } from './ui/CardFeedback';
import { Skeleton } from './ui/Skeleton';

/// The account's gyms, read by each settings page that lists them.
export function useGymsView() {
  const { gym, apply } = useContext(GymAvailabilityContext);
  const [view, setView] = useState<GymsView | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    api.gyms(controller.signal).then(setView).catch(failure => {
      if (!controller.signal.aborted) setLoadError(failure instanceof Error ? failure.message : 'Could not load your gyms.');
    });
    return () => controller.abort();
  }, [reload]);

  // An account's first gym is made by this read, so the rest of the app learns of it here.
  const firstGym = view !== null && gym === null;
  useEffect(() => { if (firstGym && view) void apply?.(view); }, [firstGym]);

  return { view, setView, loadError, retry: () => setReload(value => value + 1) };
}

export function GymsLoading({ error, onRetry }: { error: string; onRetry: () => void }) {
  return error
    ? <CardFeedback title="Could not load your gyms" message={error} action={{ label: 'Retry', onClick: onRetry }} />
    : <div className="panel settings-card" role="status" aria-label="Loading your gyms"><Skeleton className="load-settings-skeleton" /></div>;
}
