import { useSyncExternalStore, type ReactNode } from 'react';
import { GymAvailabilityContext } from '../lib/gymAvailability';
import { DefaultRestContext } from '../lib/defaultRest';
import { TrackRirContext, tracksRir } from '../lib/trackRir';
import type { AppState } from './useApp';
import { useGymProfiles } from './useGymProfiles';
import { ServerOfflineContext, ServerUpdatingContext, ViewReadCanFetchContext, ViewReadScopeContext } from '../lib/viewReadScope';
import { isWaitingForServer, subscribeServerWait } from '../lib/serverWait';

/// Account-wide settings every screen reads without threading them through props. `refreshing` is the
/// lifter pulling the page down, which has a loader of its own.
export function AppContexts({ app, refreshing, children }: { app: AppState; refreshing: boolean; children: ReactNode }) {
  const gyms = useGymProfiles(app);
  const waiting = useSyncExternalStore(subscribeServerWait, isWaitingForServer);
  const scope = JSON.stringify([app.data?.account.id, app.data?.resourceVersions]);
  return <TrackRirContext value={tracksRir(app.data!.preferences)}>
    <DefaultRestContext value={app.data!.preferences.restSeconds ?? 90}>
      <ViewReadScopeContext value={scope}>
        <ViewReadCanFetchContext value={!app.offline && !app.unconfirmed}>
          <ServerOfflineContext value={app.offline}>
            <ServerUpdatingContext value={waiting && !app.offline && !refreshing}>
              <GymAvailabilityContext value={gyms}>{children}</GymAvailabilityContext>
            </ServerUpdatingContext>
          </ServerOfflineContext>
        </ViewReadCanFetchContext>
      </ViewReadScopeContext>
    </DefaultRestContext>
  </TrackRirContext>;
}
