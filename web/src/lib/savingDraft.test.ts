import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import { editStillSaving, newestDraft, whileSaving } from './savingDraft';

const draft = (id: string, name: string) => ({ id, name }) as Session;

describe('the newest copy of a workout being edited', () => {
  it('is the edit itself until its save has landed', async () => {
    const stored = draft('w-1', 'before'), edited = draft('w-1', 'after');
    let land!: () => void;
    const saved = whileSaving(edited, () => new Promise<void>(resolve => { land = resolve; }));
    expect(newestDraft(stored)).toBe(edited);
    expect(editStillSaving()).toBe(true);
    expect(newestDraft(draft('w-2', 'another workout')).name).toBe('another workout');
    land();
    await saved;
    expect(editStillSaving()).toBe(false);
    expect(newestDraft(stored)).toBe(stored);
  });

  it('stays with the later of two edits when the first one lands', async () => {
    const stored = draft('w-1', 'before'), later = draft('w-1', 'second');
    const lands: (() => void)[] = [];
    const save = () => new Promise<void>(resolve => { lands.push(resolve); });
    const first = whileSaving(draft('w-1', 'first'), save), second = whileSaving(later, save);
    lands[0]();
    await first;
    expect(newestDraft(stored)).toBe(later);
    lands[1]();
    await second;
    expect(newestDraft(stored)).toBe(stored);
  });

  it('goes back to the stored copy when the edit could not be saved', async () => {
    const stored = draft('w-1', 'before');
    await expect(whileSaving(draft('w-1', 'after'), () => Promise.reject(new Error('Storage is full.')))).rejects.toThrow('Storage is full.');
    expect(newestDraft(stored)).toBe(stored);
  });
});
