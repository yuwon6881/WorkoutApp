/// `waking`: the launch read is still out, so this device's own data is all there is for now.
export type PreviewConnection = 'live' | 'waking' | 'offline';

type PreviewSources = {
  connection: PreviewConnection;
  /** The server's plan could not be read. */
  failed: boolean;
  /** The server's plan is here with its planned weights. */
  ready: boolean;
  /** A copy saved on this device can be started as it is. */
  saved: boolean;
  /** Its targets were planned for another gym, or before newer workouts. */
  outdated: boolean;
  /** Such a copy was on screen, though the server may have outdated it since. */
  held: boolean;
  /** The plan is known, from the server or as it was last read. */
  known: boolean;
  /** It can be drawn: its planned weights are here too, so nothing shifts when they arrive. */
  drawable: boolean;
  /** Its day is a rest day, which cannot be started. */
  rest: boolean;
};

type PreviewPlan = {
  shows: 'saved' | 'plan' | 'loading' | 'error' | 'nothing';
  /** What Start begins: the saved copy, which needs no server, or a workout the server makes. */
  starts: 'saved' | 'server' | null;
  /** Said over the plan. Without a server: the copy is ready, or a connection is needed. While one is
      still being asked: only that the copy's targets are old, so waiting for new ones is a choice. */
  notice: 'saved' | 'connect' | 'outdated' | null;
  /** The server is still being asked, whatever is already on screen. */
  checking: boolean;
};

/// Which copy of a workout its preview shows and which one Start begins. The server's plan wins once it is
/// here; until then what this device holds is shown, and a saved copy can be started without waiting.
export function previewPlan({ connection, failed, ready, saved, outdated, held, known, drawable, rest }: PreviewSources): PreviewPlan {
  const checking = connection !== 'offline' && !failed && !ready;
  if (connection === 'live' && ready) return { shows: 'plan', starts: rest ? null : 'server', notice: null, checking };
  if (connection === 'offline' || failed) {
    if (saved) return { shows: 'saved', starts: 'saved', notice: 'saved', checking };
    if (known) return { shows: 'plan', starts: null, notice: 'connect', checking };
    return { shows: failed ? 'error' : 'nothing', starts: null, notice: null, checking };
  }
  const starts = saved ? 'saved' as const : connection === 'live' && (known || held) && !rest ? 'server' as const : null;
  return { shows: held ? 'saved' : drawable ? 'plan' : 'loading', starts, notice: saved && outdated ? 'outdated' : null, checking };
}
