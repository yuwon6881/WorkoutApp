export type AutosaveState = 'idle' | 'held' | 'saving' | 'saved' | 'failed';

/// Saves the newest value shortly after the last change, one request at a time and in order. A value
/// changed while an earlier one is still saving waits for it, so each save starts from the revision
/// the one before it returned. A failed value is kept for `retry`; a newer one replaces it. A held
/// value waits for a flush instead of the clock, and one that is already saved is never sent.
export function createAutosave<T>({ save, isSaved = () => false, onState, delay = 600 }: {
  save: (value: T) => Promise<void>;
  /** Whether a value is what is stored now, judged when its turn comes. */
  isSaved?: (value: T) => boolean;
  onState: (state: AutosaveState, failure?: unknown) => void;
  delay?: number;
}) {
  let queued: { value: T; held: boolean } | null = null;
  let failed: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending = false;
  let done: Promise<void> = Promise.resolve();

  async function send() {
    sending = true;
    while (queued && !queued.held) {
      const current: { value: T } = queued;
      queued = null;
      failed = null;
      if (isSaved(current.value)) { onState('idle'); continue; }
      onState('saving');
      try {
        await save(current.value);
        if (!queued) onState('saved');
      } catch (failure) {
        if (!queued) {
          failed = current;
          onState('failed', failure);
        }
      }
    }
    sending = false;
    if (queued) onState('held');
  }

  /** Settles once everything released so far has been sent. */
  function drain() {
    clearTimeout(timer);
    if (!sending) done = send();
    return done;
  }

  return {
    push(value: T) {
      queued = { value, held: false };
      clearTimeout(timer);
      timer = setTimeout(() => void drain(), delay);
    },
    /** Keeps a value until `flush`, for a choice that is often tried and taken back. */
    hold(value: T) {
      clearTimeout(timer);
      failed = null;
      queued = sending || !isSaved(value) ? { value, held: true } : null;
      onState(sending ? 'saving' : queued ? 'held' : 'idle');
    },
    /** Sends a pushed value now, such as when its field is left; a held one goes on waiting. */
    settle() { return drain(); },
    /** Sends whatever is waiting, held or not, such as when the page is closed. */
    flush() {
      if (queued) queued.held = false;
      return drain();
    },
    /** Drops a value that is no longer wanted before it is sent. */
    discard() {
      if (queued?.held && !sending) onState('idle');
      queued = null;
      clearTimeout(timer);
    },
    retry() {
      if (!queued && failed) queued = { value: failed.value, held: false };
      return drain();
    }
  };
}
