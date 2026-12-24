/// Typing in an open list or menu jumps to the entry it names, as a native select does.
const PAUSE_MS = 700;

/// The letters typed so far. A pause starts a new word, so an old search never lingers.
export function createTypeahead(now: () => number = () => performance.now()) {
  let text = '';
  let last = Number.NEGATIVE_INFINITY;
  const typing = () => text !== '' && now() - last < PAUSE_MS;
  return {
    typing,
    /** Forgets the letters typed, for a list that has just been opened. */
    clear() { text = ''; },
    push(key: string): string {
      text = typing() ? text + key : key;
      last = now();
      return text;
    }
  };
}

/// A key that types something, rather than one that moves, edits or belongs to a shortcut.
export function isTypedKey(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean {
  return event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
}

/**
 * The entry a typed word leads to, or -1. One letter pressed again walks through the entries that
 * start with it; a longer word stays on the entry it already matches.
 */
export function typeaheadMatch(labels: readonly string[], typed: string, from: number): number {
  const word = typed.toLowerCase();
  const repeated = [...word].every(letter => letter === word[0]);
  const search = (prefix: string, start: number) => {
    for (let step = 0; step < labels.length; step += 1) {
      const index = (Math.max(0, start) + step) % labels.length;
      if (labels[index].trim().toLowerCase().startsWith(prefix)) return index;
    }
    return -1;
  };
  if (!word || labels.length === 0) return -1;
  const whole = word.length > 1 ? search(word, from) : -1;
  return whole >= 0 || !repeated ? whole : search(word[0], from + 1);
}
