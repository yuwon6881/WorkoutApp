import type { Session } from '../types';

/// The workout as last edited here, while that edit is still on its way to this device's storage. A
/// workout closed and opened again in that moment would otherwise start from the copy before the edit,
/// show the old figure, and send it back to the server with the next one.
const saving = new Map<string, Session>();

export async function whileSaving<T>(draft: Session, save: () => Promise<T>): Promise<T> {
  saving.set(draft.id, draft);
  try { return await save(); }
  // A later edit made meanwhile is the newer copy and stays until its own save is done.
  finally { if (saving.get(draft.id) === draft) saving.delete(draft.id); }
}

export const newestDraft = (stored: Session): Session => saving.get(stored.id) ?? stored;
