import { useCallback, useEffect, useRef, useState } from 'react';
import type { Exercise, DraftWorkout, ImportDraft, ImportView } from '../types';
import { ApiError, api } from '../lib/api';
import { validateDraftWorkout, validateName } from '../lib/validation';
import { changedDraftDays, shareUnchangedDays } from '../lib/importDraftDiff';
import { ImportGoneError, newerImport, saveCombined, type AskConflict } from '../lib/importConflict';

type Options = {
  catalog?: readonly Exercise[];
  selected: ImportView | null;
  setSelected: (view: ImportView | null) => void;
  draft: ImportDraft | null;
  setDraft: (draft: ImportDraft | null | ((current: ImportDraft | null) => ImportDraft | null)) => void;
  onChanged: () => Promise<void>;
  setSaveError: (message: string) => void;
  /// Asks which version wins where this device and another changed the same thing.
  askConflict: AskConflict;
  /// Another device's changes were combined with this one's.
  onCombined: () => void;
  /// The import was finished or discarded elsewhere, so nothing more can be saved to it.
  onGone: () => void;
};

type Send = (view: ImportView) => Promise<ImportView>;

/// Import review has two editors which can both write the same JSON document. Every write is
/// serialized here and carries the revision returned by the previous write, so a slower response
/// can never replace a newer local substitution or week reorder. A write refused because another
/// device saved first is combined with that save rather than retried into the same refusal.
export function useImportDraftSaver({ catalog, selected, setSelected, draft, setDraft, onChanged, setSaveError, askConflict, onCombined, onGone }: Options) {
  /// The import exactly as the server last returned it; `draftRef` is what is on screen.
  const serverRef = useRef(selected);
  const draftRef = useRef(draft);
  const queueRef = useRef(Promise.resolve());
  const pendingRef = useRef(0);
  const [pending, setPending] = useState(0);
  const [localDirty, setLocalDirty] = useState(false);
  const dirtyRef = useRef(false);
  /// Why the draft on screen is not saved, and the edit it was found on. Only a write that carried
  /// that edit settles it.
  const failureRef = useRef<{ message: string; version: number } | null>(null);
  const editVersion = useRef(0);
  /// Moves on whenever the server's draft gains something the edits still waiting do not have.
  const generation = useRef(0);

  useEffect(() => {
    const server = serverRef.current;
    if (server?.id !== selected?.id) {
      editVersion.current++; dirtyRef.current = false; failureRef.current = null;
      setLocalDirty(false); setSaveError(''); draftRef.current = selected?.draft ?? null;
      serverRef.current = selected;
    } else if (selected && server && (selected.revision > server.revision || !server.draft)) {
      serverRef.current = selected;
    }
  }, [selected, setSaveError]);
  useEffect(() => { if (draft !== null) draftRef.current = draft; }, [draft]);

  const markDirty = useCallback((dirty: boolean) => { dirtyRef.current = dirty; setLocalDirty(dirty); }, []);
  const fail = useCallback((message: string, version: number) => { failureRef.current = { message, version }; setSaveError(message); }, [setSaveError]);
  const settleFailure = useCallback((version: number) => {
    if (failureRef.current && failureRef.current.version > version) return;
    failureRef.current = null;
    setSaveError('');
  }, [setSaveError]);

  const applyView = useCallback((view: ImportView) => {
    serverRef.current = view;
    // Days the save did not change keep their identity, so only the edited day re-renders.
    const shown = view.draft ? shareUnchangedDays(draftRef.current, view.draft) : view.draft;
    draftRef.current = shown;
    setDraft(shown);
    setSelected(shown === view.draft ? view : { ...view, draft: shown });
    markDirty(false);
    settleFailure(editVersion.current);
  }, [markDirty, setDraft, setSelected, settleFailure]);

  /// Shows a saved view. A newer local edit stays on screen while its own write waits its turn; the
  /// response still advances the server revision that write will carry.
  const settle = useCallback((saved: ImportView, version: number) => {
    settleFailure(version);
    if (editVersion.current === version) { applyView(saved); return; }
    serverRef.current = saved;
    setSelected({ ...saved, draft: draftRef.current });
  }, [applyView, setSelected, settleFailure]);

  /// Runs one write at a time, counted as pending from now until it ends.
  const queue = useCallback((run: () => Promise<void>) => {
    pendingRef.current += 1;
    setPending(pendingRef.current);
    const counted = () => run().finally(() => {
      pendingRef.current = Math.max(0, pendingRef.current - 1);
      setPending(pendingRef.current);
    });
    const result = queueRef.current.then(counted, counted);
    queueRef.current = result.then(() => undefined, () => undefined);
    return result;
  }, []);

  /// Writes `next`, a draft edited from what the server held when it was made. `send` is the small
  /// request that says only what changed; the whole draft goes instead once an earlier write failed
  /// (it carries that edit too) or the server has moved on from the draft it was edited from.
  const write = useCallback(async (next: ImportDraft, base: ImportDraft, startedAt: number, send: Send): Promise<ImportView> => {
    const server = serverRef.current!;
    const combine = async (latest: ImportView) => {
      const result = await saveCombined({ base, mine: next, latest, ask: askConflict });
      generation.current++;
      if (result.combined && latest !== server) onCombined();
      return result.view;
    };
    if (generation.current !== startedAt) return combine(server);
    try {
      return await (failureRef.current ? api.editImport(server.id, next, server.revision) : send(server));
    } catch (failure) {
      return combine(await newerImport(server, failure));
    }
  }, [askConflict, onCombined]);

  const enqueue = useCallback((next: ImportDraft, send: Send, failureMessage: string) => {
    const version = ++editVersion.current;
    const startedAt = generation.current;
    const importId = serverRef.current?.id;
    const base = serverRef.current?.draft ?? next;
    draftRef.current = next;
    setDraft(next);
    markDirty(true);
    if (!failureRef.current) setSaveError('');
    return queue(async () => {
      if (serverRef.current?.id !== importId) return;
      try {
        const saved = await write(next, base, startedAt, send);
        if (serverRef.current?.id !== importId) return;
        settle(saved, version);
        // The app-wide refresh only updates the import list beside this screen; the saved view is
        // already applied, so the next queued save and the editor never wait on it.
        void onChanged();
      } catch (failure) {
        if (serverRef.current?.id !== importId) return;
        fail(failure instanceof Error ? failure.message : failureMessage, version);
        if (failure instanceof ImportGoneError) onGone();
      }
    });
  }, [fail, markDirty, onChanged, onGone, queue, setDraft, setSaveError, settle, write]);

  /// Keeps an edit that is not valid yet on screen, unsaved, with the reason.
  const hold = useCallback((next: ImportDraft, reason: string) => {
    const version = ++editVersion.current;
    draftRef.current = next;
    setDraft(next);
    markDirty(true);
    fail(reason, version);
    return Promise.resolve();
  }, [fail, markDirty, setDraft]);

  const persist = useCallback((next: ImportDraft) => {
    const invalid = validateName(next.programName, 'Program name');
    if (invalid) return hold(next, invalid);
    return enqueue(next, view => api.editImport(view.id, next, view.revision), 'Could not save your changes.');
  }, [enqueue, hold]);

  const persistDay = useCallback((day: DraftWorkout) => {
    const current = draftRef.current;
    if (!current) return Promise.resolve();
    const next = { ...current, workouts: current.workouts.map(item => item.lineId === day.lineId ? day : item) };
    const invalid = validateDraftWorkout(day, catalog) ?? (failureRef.current ? validateName(next.programName, 'Program name') : undefined);
    if (invalid) return hold(next, invalid);
    return enqueue(next, view => api.editImportDay(view.id, day, view.revision), 'Could not save this day.');
  }, [catalog, enqueue, hold]);

  const flush = useCallback(async (requireClean = true) => {
    await queueRef.current;
    if (requireClean && (dirtyRef.current || failureRef.current))
      throw new Error(failureRef.current?.message ?? 'Save your draft changes before creating the program.');
  }, []);

  /// Runs a request that acts on the saved import itself (restore, accept). Nothing typed here is
  /// at stake, so when another device saved first its version is simply shown.
  const act = useCallback(async <T,>(request: (view: ImportView) => Promise<T>): Promise<T> => {
    const view = serverRef.current!;
    try {
      return await request(view);
    } catch (failure) {
      let latest: ImportView;
      try {
        latest = await newerImport(view, failure);
      } catch (settled) {
        if (settled instanceof ImportGoneError) onGone();
        throw settled;
      }
      generation.current++;
      applyView(latest);
      throw new ApiError('This import was changed on another device. The newest version is shown now. Check it, then try again.', 409);
    }
  }, [applyView, onGone]);

  /// The caller shows a failure: nothing in the draft is unsaved because of it.
  const mutate = useCallback((request: (view: ImportView, revision: number) => Promise<ImportView>) => {
    const version = editVersion.current;
    return queue(async () => {
      if (failureRef.current || dirtyRef.current) throw new Error(failureRef.current?.message ?? 'Save the draft changes first.');
      if (!serverRef.current) return;
      const saved = await act(view => request(view, view.revision));
      generation.current++;
      settle(saved, version);
      void onChanged();
    });
  }, [act, onChanged, queue, settle]);

  const revision = useCallback(() => serverRef.current?.revision, []);
  const editLocal = useCallback((next: ImportDraft) => {
    editVersion.current++; draftRef.current = next; markDirty(true); setDraft(next);
  }, [markDirty, setDraft]);
  const retry = useCallback(async () => {
    if (draftRef.current) await persist(draftRef.current);
    await flush();
  }, [persist, flush]);

  // Explicit exercise saves must reject failures so the editor retains its held edits for retry.
  // An edit applied to every occurrence touches a handful of days in a program that can run to
  // hundreds, so only those days are sent; a whole-draft save would upload the entire program.
  const persistExercise = useCallback((next: ImportDraft) => {
    const current = draftRef.current;
    const days = current ? changedDraftDays(current, next) : null;
    if (days?.length === 0 && !failureRef.current) return Promise.resolve();
    const version = editVersion.current;
    const startedAt = generation.current;
    const base = serverRef.current?.draft ?? next;
    return queue(async () => {
      try {
        const saved = await write(next, base, startedAt, view => days
          ? api.editImportDays(view.id, days, view.revision)
          : api.editImport(view.id, next, view.revision));
        // Edits made while this one was on its way do not contain it, so they are combined with it.
        generation.current++;
        settle(saved, version);
        void onChanged();
      } catch (failure) {
        // The held edits stay in the editor, which shows this; the draft itself lost nothing.
        if (failure instanceof ImportGoneError) onGone();
        throw failure instanceof Error ? failure : new Error('Could not save this exercise.');
      }
    });
  }, [onChanged, onGone, queue, settle, write]);

  return { persist, persistDay, persistExercise, flush, mutate, act, revision, applyView, editLocal, retry, pending: pending > 0, localDirty };
}
