import { useEffect } from 'react';
import type { RestState } from '../lib/restTimer';
import type { Session } from '../types';
import type { AppState } from './useApp';
import { useLiveWorkoutSync } from './useLiveWorkoutSync';
import { useShellRestTimer } from './useShellRestTimer';

/// Drives the shell's rest timer from its own chunk: the timer, alarm and rest-alert scheduling are
/// not needed for first paint, so the shell mounts this beside every screen and receives the rest
/// state once it is running. Keeping the open workout level with other devices waits for the same moment.
export function ShellRestTimer({ app, onState, onFinished, ...options }: Omit<Parameters<typeof useShellRestTimer>[0], 'app'> & {
  app: AppState;
  onState: (state: RestState) => void;
  onFinished: (session: Session) => void | Promise<void>;
}) {
  useLiveWorkoutSync(app, onFinished);
  const restState = useShellRestTimer({ app, ...options });
  useEffect(() => { onState(restState); }, [restState, onState]);
  return null;
}
