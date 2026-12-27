import { createContext, useContext } from 'react';

/// The account's own rest between sets, for a plan that names none. It is the server's default until
/// the account has chosen one.
export const DefaultRestContext = createContext(90);

export const useDefaultRest = (): number => useContext(DefaultRestContext);
