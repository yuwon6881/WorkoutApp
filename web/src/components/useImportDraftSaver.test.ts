import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DraftWorkout, ImportDraft, ImportView } from '../types';
import { ApiError, api } from '../lib/api';
import { useImportDraftSaver } from './useImportDraftSaver';

// Execute the write coordinator with stable hook refs; UI rendering is covered by Playwright.
vi.mock('react', () => ({
  useRef: <T>(current: T) => ({ current }),
  useCallback: <T>(callback: T) => callback,
  useEffect: () => undefined,
  useState: <T>(value: T) => [value, vi.fn()]
}));

const day = (lineId: string, name = lineId): DraftWorkout => ({
  lineId, week: 1, name, focus: null, notes: null, block: null, phase: null, phaseWeek: 1, isRestDay: true, exercises: []
});
const draft: ImportDraft = { programName: 'Original', workouts: [] };
const twoDays: ImportDraft = { programName: 'Original', workouts: [day('a'), day('b')] };
const viewOf = (value: ImportDraft, revision: number) => ({ id: 'import-1', status: 'ready', revision, draft: value }) as ImportView;
const named = (value: ImportDraft, lineId: string, name: string): ImportDraft => ({
  ...value, workouts: value.workouts.map(item => item.lineId === lineId ? { ...item, name } : item)
});
const stale = () => new ApiError('This changed on another device. Refresh to see the newer version before saving.', 409);

function fixture(start: ImportDraft = draft) {
  const setDraft = vi.fn();
  const setSaveError = vi.fn();
  const askConflict = vi.fn(async () => 'mine' as const);
  const onCombined = vi.fn();
  const onGone = vi.fn();
  const saver = useImportDraftSaver({ selected: viewOf(start, 3), draft: start, setDraft, setSaveError, setSelected: vi.fn(),
    onChanged: async () => undefined, askConflict, onCombined, onGone });
  return { saver, setDraft, setSaveError, askConflict, onCombined, onGone };
}
afterEach(() => vi.restoreAllMocks());

describe('import write integrity', () => {
  it('refuses flush after a failed save and retries the complete held draft', async () => {
    const next = { ...draft, programName: 'Changed' };
    const save = vi.spyOn(api, 'editImport').mockRejectedValueOnce(new Error('Save failed'))
      .mockResolvedValueOnce(viewOf(next, 4));
    const { saver } = fixture();
    await saver.persist(next);
    await expect(saver.flush()).rejects.toThrow('Save failed');
    await saver.retry();
    await expect(saver.flush()).resolves.toBeUndefined();
    expect(save.mock.calls[1]).toEqual(['import-1', next, 3]);
  });

  it('does not let another mutation bypass a failed draft save', async () => {
    vi.spyOn(api, 'editImport').mockRejectedValue(new Error('Save failed'));
    const request = vi.fn(async () => viewOf(draft, 4));
    const { saver } = fixture();
    await saver.persist({ ...draft, programName: 'Changed' });
    await expect(saver.mutate(request)).rejects.toThrow('Save failed');
    expect(request).not.toHaveBeenCalled();
  });

  it('allows a queued exercise mutation after the preceding draft save succeeds', async () => {
    let release!: (view: ImportView) => void;
    vi.spyOn(api, 'editImport').mockReturnValue(new Promise(resolve => { release = resolve; }));
    const next = { ...draft, programName: 'Changed' };
    const request = vi.fn(async () => viewOf(next, 5));
    const { saver } = fixture();
    const saving = saver.persist(next);
    await Promise.resolve();
    const mutation = saver.mutate(request);
    release(viewOf(next, 4));
    await saving;
    await mutation;
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ revision: 4 }), 4);
    await expect(saver.flush()).resolves.toBeUndefined();
  });

  it('does not overwrite a later unsaved name edit with an earlier response', async () => {
    let release!: (view: ImportView) => void;
    vi.spyOn(api, 'editImport').mockReturnValue(new Promise(resolve => { release = resolve; }));
    const { saver, setDraft } = fixture();
    const saving = saver.persist({ ...draft, programName: 'First' });
    await Promise.resolve();
    const latest = { ...draft, programName: 'Still typing' };
    saver.editLocal(latest);
    release(viewOf({ ...draft, programName: 'First' }, 4));
    await saving;
    expect(setDraft).toHaveBeenLastCalledWith(latest);
    await expect(saver.flush()).rejects.toThrow('Save your draft changes');
  });
});

describe('recovering from an edit that did not save', () => {
  it('saves the corrected day, and everything held with it, once the edit is valid again', async () => {
    const save = vi.spyOn(api, 'editImport').mockImplementation(async (_id, next, revision) => viewOf(next as ImportDraft, revision! + 1));
    const { saver, setSaveError } = fixture(twoDays);
    await saver.persistDay(day('a', ''));
    expect(setSaveError).toHaveBeenLastCalledWith('Workout name is required.');
    expect(save).not.toHaveBeenCalled();
    await saver.persistDay(day('a', 'Fixed'));
    expect(save).toHaveBeenCalledWith('import-1', named(twoDays, 'a', 'Fixed'), 3);
    expect(setSaveError).toHaveBeenLastCalledWith('');
    await expect(saver.flush()).resolves.toBeUndefined();
  });

  it('keeps reporting an invalid edit when an earlier save finishes after it', async () => {
    let release!: (view: ImportView) => void;
    vi.spyOn(api, 'editImportDay').mockReturnValue(new Promise(resolve => { release = resolve; }));
    const { saver, setDraft } = fixture(twoDays);
    const saving = saver.persistDay(day('a', 'Saved'));
    await Promise.resolve();
    await saver.persistDay(day('b', ''));
    release(viewOf(named(twoDays, 'a', 'Saved'), 4));
    await saving;
    expect(setDraft).toHaveBeenLastCalledWith(named(named(twoDays, 'a', 'Saved'), 'b', ''));
    await expect(saver.flush()).rejects.toThrow('Workout name is required.');
  });
});

describe('an import another device also changed', () => {
  it('combines both devices\' edits without asking when they touch different days', async () => {
    const theirs = named(twoDays, 'b', 'Theirs');
    vi.spyOn(api, 'editImportDay').mockRejectedValue(stale());
    vi.spyOn(api, 'getImport').mockResolvedValue(viewOf(theirs, 7));
    const save = vi.spyOn(api, 'editImport').mockImplementation(async (_id, next, revision) => viewOf(next as ImportDraft, revision! + 1));
    const { saver, askConflict, onCombined, setSaveError } = fixture(twoDays);
    await saver.persistDay(day('a', 'Mine'));
    expect(askConflict).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledWith('import-1', named(theirs, 'a', 'Mine'), 7);
    expect(onCombined).toHaveBeenCalledOnce();
    expect(saver.revision()).toBe(8);
    expect(setSaveError).toHaveBeenLastCalledWith('');
  });

  it('asks when both changed the same day and saves the chosen version', async () => {
    vi.spyOn(api, 'editImportDay').mockRejectedValue(stale());
    vi.spyOn(api, 'getImport').mockResolvedValue(viewOf(named(twoDays, 'a', 'Theirs'), 7));
    const save = vi.spyOn(api, 'editImport').mockImplementation(async (_id, next, revision) => viewOf(next as ImportDraft, revision! + 1));
    const { saver, askConflict } = fixture(twoDays);
    await saver.persistDay(day('a', 'Mine'));
    expect(askConflict).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith('import-1', named(twoDays, 'a', 'Mine'), 7);
  });

  it('takes its own save as done when only the answer was lost', async () => {
    const mine = named(twoDays, 'a', 'Mine');
    vi.spyOn(api, 'editImportDay').mockRejectedValue(stale());
    vi.spyOn(api, 'getImport').mockResolvedValue(viewOf(mine, 4));
    const save = vi.spyOn(api, 'editImport');
    const { saver, askConflict, onCombined } = fixture(twoDays);
    await saver.persistDay(day('a', 'Mine'));
    expect(save).not.toHaveBeenCalled();
    expect(askConflict).not.toHaveBeenCalled();
    expect(onCombined).not.toHaveBeenCalled();
    await expect(saver.flush()).resolves.toBeUndefined();
  });

  it('combines edits that were already waiting when the other device\'s changes arrived', async () => {
    const theirs = { ...twoDays, programName: 'Renamed elsewhere' };
    vi.spyOn(api, 'editImportDay').mockRejectedValueOnce(stale());
    vi.spyOn(api, 'getImport').mockResolvedValue(viewOf(theirs, 7));
    const save = vi.spyOn(api, 'editImport').mockImplementation(async (_id, next, revision) => viewOf(next as ImportDraft, revision! + 1));
    const { saver, setDraft } = fixture(twoDays);
    const first = saver.persistDay(day('a', 'Mine A'));
    const second = saver.persistDay(day('b', 'Mine B'));
    await first; await second;
    const expected = named(named(theirs, 'a', 'Mine A'), 'b', 'Mine B');
    expect(save).toHaveBeenLastCalledWith('import-1', expected, 8);
    expect(setDraft).toHaveBeenLastCalledWith(expected);
  });

  it('keeps a saved exercise edit when a day edit made meanwhile did not contain it', async () => {
    const exercise = { lineId: 'x', sourceName: 'Row', exerciseId: null, notes: null, sets: [], sequenceGroup: '', substitutions: [] };
    const start = { programName: 'Plan', workouts: [{ ...day('a'), isRestDay: false, exercises: [{ ...exercise, sets: [
      { repMin: 8, repMax: 8, targetRpe: 8, restSeconds: null }] }] }] } as unknown as ImportDraft;
    const noted = { ...start, workouts: [{ ...start.workouts[0], exercises: [{ ...start.workouts[0].exercises[0], notes: 'Slow' }] }] };
    let release!: (view: ImportView) => void;
    vi.spyOn(api, 'editImportDays').mockReturnValue(new Promise(resolve => { release = resolve; }));
    const save = vi.spyOn(api, 'editImport').mockImplementation(async (_id, next, revision) => viewOf(next as ImportDraft, revision! + 1));
    const { saver, askConflict } = fixture(start);
    const exerciseSave = saver.persistExercise(noted);
    await Promise.resolve();
    const daySave = saver.persistDay({ ...start.workouts[0], name: 'Renamed' });
    release(viewOf(noted, 4));
    await exerciseSave; await daySave;
    expect(askConflict).not.toHaveBeenCalled();
    const sent = save.mock.calls[0][1] as ImportDraft;
    expect([sent.workouts[0].name, sent.workouts[0].exercises[0].notes]).toEqual(['Renamed', 'Slow']);
  });

  it('shows the newest version instead of acting on a stale one', async () => {
    const theirs = named(twoDays, 'b', 'Theirs');
    vi.spyOn(api, 'getImport').mockResolvedValue(viewOf(theirs, 7));
    const { saver, setDraft } = fixture(twoDays);
    await expect(saver.act(async () => { throw stale(); })).rejects.toThrow('newest version is shown');
    expect(setDraft).toHaveBeenLastCalledWith(theirs);
    expect(saver.revision()).toBe(7);
  });

  it('reports an import that was finished or discarded elsewhere', async () => {
    vi.spyOn(api, 'editImportDay').mockRejectedValue(new ApiError('That import no longer exists.', 404));
    vi.spyOn(api, 'getImport').mockRejectedValue(new ApiError('That import no longer exists.', 404));
    const { saver, onGone } = fixture(twoDays);
    await saver.persistDay(day('a', 'Mine'));
    expect(onGone).toHaveBeenCalledOnce();
  });

  it('shows a refusal that is not about another device as it is', async () => {
    vi.spyOn(api, 'editImportDay').mockRejectedValue(new ApiError('That day no longer exists.', 404));
    vi.spyOn(api, 'getImport').mockResolvedValue(viewOf(twoDays, 3));
    const { saver, setSaveError } = fixture(twoDays);
    await saver.persistDay(day('a', 'Mine'));
    expect(setSaveError).toHaveBeenLastCalledWith('That day no longer exists.');
  });
});
