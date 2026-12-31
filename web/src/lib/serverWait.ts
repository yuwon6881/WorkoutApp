/// Whether what is on screen is a saved copy that the server has still to confirm or replace. A
/// server that has gone to sleep takes many seconds to answer its first read, and until then the
/// page shows what this device last saved. Reads that will replace something already shown are
/// counted here, so the page can say it is waiting (components/ServerStatus.tsx, ui/UpdatingLine.tsx).

/// A server that is awake answers sooner than this, and a sign that only flashes is noise.
export const SLOW_ANSWER_MS = 700;
/// One answer often starts the next read (the launch, then the calendar), so the sign outlasts the gap.
export const SETTLED_MS = 250;

let reading = 0;
let waiting = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function follow() {
  clearTimeout(timer);
  const next = reading > 0;
  if (next === waiting) return;
  timer = setTimeout(() => {
    waiting = next;
    listeners.forEach(listener => listener());
  }, next ? SLOW_ANSWER_MS : SETTLED_MS);
}

/// Counts a read until it settles, however it settles, and hands the same read back.
export function replacingShown<T>(read: Promise<T>): Promise<T> {
  reading += 1;
  if (reading === 1) follow();
  const settled = () => {
    reading -= 1;
    if (reading === 0) follow();
  };
  read.then(settled, settled);
  return read;
}

export const isWaitingForServer = () => waiting;

export function subscribeServerWait(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
