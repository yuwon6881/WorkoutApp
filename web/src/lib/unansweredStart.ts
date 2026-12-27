type UnansweredStart = { accountId: string; templateId: string; mutationId: string; at: number };

const STORAGE_KEY = 'workout-start-unanswered-v1';
const KEPT_MS = 24 * 60 * 60_000;

/// Remembers an online start until the server answers it. A connection lost in between leaves it unknown
/// whether the workout was made there. When the lifter then starts the saved copy instead, naming this
/// start lets the server drop the empty workout nobody has seen rather than refuse the real one.
export function noteStart(accountId: string, templateId: string, mutationId: string): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ accountId, templateId, mutationId, at: Date.now() } satisfies UnansweredStart)); }
  catch { /* Without storage a second start is refused, and the lifter settles the two by hand. */ }
}

export function forgetStart(): void {
  try { localStorage.removeItem(STORAGE_KEY); }
  catch { /* Storage can be unavailable. */ }
}

/// The start of this plan that is still waiting for an answer, if there is one.
export function unansweredStart(accountId: string, templateId: string): string | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as UnansweredStart | null;
    return kept?.accountId === accountId && kept.templateId === templateId && Date.now() - kept.at < KEPT_MS ? kept.mutationId : undefined;
  } catch { return undefined; }
}
