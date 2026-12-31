import { createContext, useContext } from 'react';

/** Identity and server generations for the account-scoped read cache. */
export const ViewReadScopeContext = createContext<string | null>(null);
export const useViewReadScope = () => useContext(ViewReadScopeContext);

/** Whether background network reads are allowed (online and launch-confirmed). Defaults to true. */
export const ViewReadCanFetchContext = createContext<boolean>(true);
export const useViewReadCanFetch = () => useContext(ViewReadCanFetchContext) !== false;

/** Whether the server cannot be reached, so what is not saved on this device will not come for now. */
export const ServerOfflineContext = createContext<boolean>(false);
export const useServerOffline = () => useContext(ServerOfflineContext) === true;

/** Whether the page shows a saved copy the server is taking its time to confirm (lib/serverWait.ts). */
export const ServerUpdatingContext = createContext<boolean>(false);
export const useServerUpdating = () => useContext(ServerUpdatingContext) === true;
