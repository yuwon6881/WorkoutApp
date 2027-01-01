import { useRef, useState } from 'react';

// Any arguments: each action takes whatever its page hands it.
type Actions = Record<string, (...args: any[]) => unknown>;

/// The same functions for as long as the app is open, each doing what its newest version does. A page
/// given these is not drawn again because the shell around it was, as when a pop-up opens over it.
export function useSteadyActions<T extends Actions>(actions: T): T {
  const newest = useRef(actions);
  newest.current = actions;
  const [steady] = useState(() => Object.fromEntries(Object.keys(actions)
    .map(name => [name, (...args: unknown[]) => newest.current[name]!(...args)])) as T);
  return steady;
}
