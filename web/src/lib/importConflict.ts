import type { ImportDraft, ImportView } from '../types';
import { ApiError, api } from './api';
import { mergeImportDrafts, type MergeCollision, type MergeSide } from './importDraftMerge';

/// The import being reviewed is no longer on the server: it became a program or was discarded.
export class ImportGoneError extends Error {
  constructor() { super('This import is no longer open. It was finished or discarded.'); }
}

export type AskConflict = (collisions: MergeCollision[]) => Promise<MergeSide>;

/// What the server holds now, when that is why it refused `view`'s revision. A refusal about
/// anything else is thrown back unchanged.
export async function newerImport(view: ImportView, failure: unknown): Promise<ImportView> {
  if (!(failure instanceof ApiError) || (failure.status !== 409 && failure.status !== 404)) throw failure;
  let latest: ImportView;
  try {
    latest = await api.getImport(view.id);
  } catch (reading) {
    if (reading instanceof ApiError && reading.status === 404) throw new ImportGoneError();
    throw new Error('This import changed on another device, and the newer version could not be loaded. Try again.');
  }
  if (latest.status !== 'ready' || !latest.draft) throw new ImportGoneError();
  if (latest.revision === view.revision) throw failure;
  return latest;
}

/// Saves `mine` over a server version it was not based on, keeping both sets of changes. The lifter
/// is asked only about what both devices changed. Another save landing in between starts over.
export async function saveCombined({ base, mine, latest, ask }: {
  /// The server's version `mine` was edited from.
  base: ImportDraft;
  mine: ImportDraft;
  latest: ImportView;
  ask: AskConflict;
}): Promise<{ view: ImportView; combined: boolean }> {
  for (;;) {
    const theirs = latest.draft!;
    let merge = mergeImportDrafts(base, mine, theirs);
    if (merge.collisions.length > 0) merge = mergeImportDrafts(base, mine, theirs, await ask(merge.collisions));
    // This device's own save, whose answer never arrived, is already there.
    if (!merge.addsToTheirs) return { view: latest, combined: false };
    try {
      return { view: await api.editImport(latest.id, merge.draft, latest.revision), combined: true };
    } catch (failure) {
      [base, mine, latest] = [theirs, merge.draft, await newerImport(latest, failure)];
    }
  }
}
