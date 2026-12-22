import { describe, expect, it } from 'vitest';
import type { DraftSet } from '../types';
import { addTechniqueNote, applySetType, getSetType, hasOpenReps, setTypeOptions, type SetType } from './importSetTypes';
import { withSetAdded, withSetType } from './setEditing';

const set = (patch: Partial<DraftSet> = {}): DraftSet => ({
  repMin: 8, repMax: 10, targetRpe: null, restSeconds: 90, tempo: null, loadText: null, notes: null,
  repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted', repsText: null, restText: null,
  rir: '2', warmup: false, ...patch
});
const types = setTypeOptions.map(option => option.value as SetType);
const kinds = (sets: DraftSet[]) => sets.map(getSetType);
const efforts = (sets: DraftSet[]) => sets.map(item => [item.targetRpe, item.rir]);

describe('changing a set type', () => {
  it('reads back as the type that was picked, from every type to every other', () => {
    for (const from of types) for (const to of types) {
      const start = withSetType([set(), set()], 1, from);
      expect(getSetType(withSetType(start, 1, to)[1]), `${from} to ${to}`).toBe(to);
    }
  });

  it.each([
    'Last set to failure', 'Lengthened partials to failure', 'Slow eccentric, last set to failure', 'AMRAP (leave 1 in the tank)',
    'Drop set x2', 'Myo-reps: 12 + 4 + 4', 'Pause 2 s at the chest'
  ])('drops the technique written in the coach\'s own words: %s', note => {
    for (const to of types)
      expect(getSetType(withSetType([set({ notes: note })], 0, to)[0]), to).toBe(to);
  });

  it('keeps the rest of the note', () => {
    expect(withSetType([set({ notes: 'Slow eccentric, last set to failure' })], 0, 'normal')[0].notes).toBe('Slow eccentric');
    expect(addTechniqueNote('Elbows in', 'Dropset')).toBe('Elbows in — Dropset');
    expect(applySetType(set({ notes: 'Elbows in — Dropset' }), 'normal').notes).toBe('Elbows in');
  });

  it('leaves a set alone when its own type is picked again', () => {
    const sets = [set({ notes: 'Last set to failure', targetRpe: 9, rir: null })];
    expect(withSetType(sets, 0, 'amrap')).toBe(sets);
  });

  it('keeps warm-ups first', () => {
    expect(kinds(withSetType([set(), set(), set()], 1, 'warmup'))).toEqual(['warmup', 'warmup', 'normal']);
    expect(kinds(withSetType([set({ warmup: true }), set({ warmup: true }), set()], 0, 'dropset'))).toEqual(['dropset', 'normal', 'normal']);
  });

  it('gives a set that leaves warm-up or failure the effort of the sets beside it', () => {
    const plan = [set({ warmup: true, rir: null }), set({ rir: '3' }), set({ rir: '1' })];
    expect(efforts(withSetType(plan, 0, 'normal'))[0]).toEqual([null, '3']);
    const failed = withSetType(plan, 2, 'amrap');
    expect(efforts(failed)[2]).toEqual([10, '0']);
    expect(efforts(withSetType(failed, 2, 'normal'))[2]).toEqual([null, '3']);
  });

  it('falls back to a usual effort where no set states one, and invents none for a plan that leaves it out', () => {
    expect(efforts(withSetType([set({ warmup: true, rir: null })], 0, 'normal'))).toEqual([[8, null]]);
    const unstated = [set({ warmup: true, rir: null }), set({ rir: null })];
    expect(efforts(withSetType(unstated, 0, 'normal'))).toEqual([[null, null], [null, null]]);
    expect(efforts(withSetType([set({ rir: null })], 0, 'dropset'))).toEqual([[null, null]]);
  });

  it('never gives a timed set an effort', () => {
    const timed = [set({ rir: null }), set({ rir: null })];
    for (const to of types) for (const effort of efforts(withSetType(timed, 1, to, true))) expect(effort, to).toEqual([null, null]);
  });

  it('asks for reps again when an open set stops going to failure', () => {
    const open = [set({ repsText: 'AMRAP', notes: 'To failure / AMRAP', repMin: 1, repMax: 1 })];
    expect(hasOpenReps(open[0])).toBe(true);
    for (const to of types.filter(type => type !== 'amrap')) expect(withSetType(open, 0, to)[0].repsText, to).toBeNull();
  });
});

describe('adding a set', () => {
  it('repeats the last working set, with its effort as written', () => {
    const next = withSetAdded([set({ rir: '1-2', loadText: '80%', notes: 'Dropset' })]);
    expect(next[1]).toMatchObject({ repMin: 8, repMax: 10, targetRpe: null, rir: '1-2', loadText: '80%', notes: 'Dropset', warmup: false });
  });

  it('starts the working sets after a warm-up without the warm-up\'s load or note', () => {
    const next = withSetAdded([set({ warmup: true, rir: null, loadText: '40%', notes: 'Empty bar' })]);
    expect(next[1]).toMatchObject({ warmup: false, loadText: null, notes: null, targetRpe: 8 });
  });

  it('gives a timed set seconds and nothing else', () => {
    expect(withSetAdded([set({ repMin: 30, repMax: 45, rir: null })], true)[1]).toMatchObject({ repMin: 30, repMax: 45, targetRpe: null, rir: null });
  });
});
