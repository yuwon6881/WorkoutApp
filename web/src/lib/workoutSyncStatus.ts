export type SyncTone = 'saving' | 'saved' | 'offline' | 'warning';

// The status line's sentences, reduced to the word a lifter needs at a glance. Offline is one word
// whatever is being kept meanwhile, so it does not change under a workout that is logged as usual.
export function shortSyncStatus(message: string, online: boolean): { label: string; tone: SyncTone } | null {
  if (/review|conflict/i.test(message)) return { label: 'Needs review', tone: 'warning' };
  if (/could not|not recoverable|unavailable/i.test(message)) return { label: 'Not saved', tone: 'warning' };
  if (!online) return { label: 'Offline', tone: 'offline' };
  if (!message) return null;
  if (/finished/i.test(message)) return { label: 'Finished', tone: 'saving' };
  if (/syncing/i.test(message)) return { label: 'Saving', tone: 'saving' };
  if (/synced|saved to the server/i.test(message)) return { label: 'Synced', tone: 'saved' };
  if (/saved on (this )?device|waiting for a connection|reconnect|offline/i.test(message)) return { label: 'Saved on device', tone: 'saved' };
  return { label: 'Saving', tone: 'saving' };
}
