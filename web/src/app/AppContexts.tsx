import type { ReactNode } from 'react';
import { GymAvailabilityContext } from '../lib/gymAvailability';
import { DefaultRestContext } from '../lib/defaultRest';
import { TrackRirContext, tracksRir } from '../lib/trackRir';
import type { AppState } from './useApp';
import { useGymProfiles } from './useGymProfiles';
import { ServerOfflineContext, ViewReadCanFetchContext, ViewReadScopeContext } from '../lib/viewReadScope';

/// Account-wide settings every screen reads without threading them through props.
export function AppContexts({ app, children }: { app: AppState; children: ReactNode }) {
  const gyms = useGymProfiles(app);
  const scope = JSON.stringify([app.data?.account.id, app.data?.resourceVersions]);
  return <TrackRirContext value={tracksRir(app.data!.preferences)}>
    <DefaultRestContext value={app.data!.preferences.restSeconds ?? 90}>
      <ViewReadScopeContext value={scope}>
        <ViewReadCanFetchContext value={!app.offline && !app.unconfirmed}>
          <ServerOfflineContext value={app.offline}>
            <GymAvailabilityContext value={gyms}>{children}</GymAvailabilityContext>
          </ServerOfflineContext>
        </ViewReadCanFetchContext>
      </ViewReadScopeContext>
    </DefaultRestContext>
  </TrackRirContext>;
}
