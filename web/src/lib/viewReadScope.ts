import { createContext, useContext } from 'react';

/** Identity and server generations for the account-scoped read cache. */
export const ViewReadScopeContext = createContext<string | null>(null);
export const useViewReadScope = () => useContext(ViewReadScopeContext);

/** Whether background network reads are allowed (online and launch-confirmed). Defaults to true. */
export const ViewReadCanFetchContext = createContext<boolean>(true);
export const useViewReadCanFetch = () => useContext(ViewReadCanFetchContext) !== false;
