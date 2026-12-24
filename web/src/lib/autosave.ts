export type AutosaveState = 'idle' | 'saving' | 'saved' | 'failed';

/// Saves the newest value shortly after the last change, one request at a time and in order. A value
/// changed while an earlier one is still saving waits for it, so each save starts from the revision
/// the one before it returned. A failed value is kept for `retry`; a newer one replaces it.
export function createAutosave<T>({ save, onState, delay = 600 }: {
  save: (value: T) => Promise<void>;
  onState: (state: AutosaveState, failure?: unknown) => void;
  delay?: number;
}) {
  let queued: { value: T } | null = null;
  let failed: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;

  async function drain() {
    clearTimeout(timer);
    if (running) return;
    running = true;
    while (queued) {
      const current: { value: T } = queued;
      queued = null;
      failed = null;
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
    running = false;
  }

  return {
    push(value: T) {
      queued = { value };
      clearTimeout(timer);
      timer = setTimeout(() => void drain(), delay);
    },
    /** Saves what is waiting now, such as when the page is closed. */
    flush() { return drain(); },
    /** Drops a value that is no longer wanted before it is sent. */
    discard() { queued = null; clearTimeout(timer); },
    retry() {
      queued ??= failed;
      return drain();
    }
  };
}
