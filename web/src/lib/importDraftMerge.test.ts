import { describe, expect, it } from 'vitest';
import type { DraftExercise, DraftWorkout, ImportDraft } from '../types';
import { mergeImportDrafts } from './importDraftMerge';

const exercise = (lineId: string, sourceName = 'Bench press'): DraftExercise => ({
  lineId, sourceName, exerciseId: null, notes: null, sets: [], sequenceGroup: '', substitutions: []
} as unknown as DraftExercise);
const day = (lineId: string, week: number, extra: Partial<DraftWorkout> = {}): DraftWorkout => ({
  lineId, week, name: lineId, focus: null, notes: null, exercises: [exercise(`${lineId}-x`)], block: 'Block 1', phase: null,
  phaseWeek: week, isRestDay: false, blockId: 'b1', weekId: `w${week}`, ...extra
});
const draft = (...workouts: DraftWorkout[]): ImportDraft => ({ programName: 'Plan', workouts });
const base = draft(day('a', 1), day('b', 1), day('c', 2));
const edit = (source: ImportDraft, lineId: string, change: Partial<DraftWorkout>): ImportDraft => ({
  ...source, workouts: source.workouts.map(item => item.lineId === lineId ? { ...item, ...change } : item)
});
const names = (value: ImportDraft) => value.workouts.map(item => item.name);

describe('combining an import edited on two devices', () => {
  it('keeps edits to different days from both devices without asking', () => {
    const merge = mergeImportDrafts(base, edit(base, 'a', { name: 'Mine' }), edit(base, 'c', { name: 'Theirs' }));
    expect(merge.collisions).toEqual([]);
    expect(names(merge.draft)).toEqual(['Mine', 'b', 'Theirs']);
    expect(merge.addsToTheirs).toBe(true);
  });

  it('recognises this device\'s own save, whose answer was lost, as nothing new', () => {
    const mine = edit(base, 'a', { name: 'Mine', focus: 'Push ' });
    const stored = edit(base, 'a', { name: 'Mine', focus: 'Push', notes: '', exercises: [{ ...exercise('a-x'), movementKey: 'BENCH', slotKey: 's' }] });
    const merge = mergeImportDrafts(base, mine, stored);
    expect(merge.collisions).toEqual([]);
    expect(merge.addsToTheirs).toBe(false);
  });

  it('asks about a day changed on both devices, and the choice decides that day only', () => {
    const mine = edit(edit(base, 'a', { name: 'Mine' }), 'b', { name: 'Only mine' });
    const theirs = edit(edit(base, 'a', { name: 'Theirs' }), 'c', { name: 'Only theirs' });
    const asked = mergeImportDrafts(base, mine, theirs, 'theirs');
    expect(asked.collisions).toEqual([{ key: 'a', label: 'Week 1 · Theirs, its name or notes' }]);
    expect(names(asked.draft)).toEqual(['Theirs', 'Only mine', 'Only theirs']);
    expect(names(mergeImportDrafts(base, mine, theirs, 'mine').draft)).toEqual(['Mine', 'Only mine', 'Only theirs']);
  });

  it('lays an edited day into the weeks another device rearranged', () => {
    const mine = edit(base, 'a', { name: 'Mine' });
    const theirs = draft(day('c', 1, { weekId: 'w2' }), day('a', 2, { weekId: 'w1' }), day('b', 2, { weekId: 'w1' }), day('d', 3));
    const merge = mergeImportDrafts(base, mine, theirs);
    expect(merge.collisions).toEqual([]);
    expect(merge.draft.workouts.map(item => [item.name, item.week, item.weekId])).toEqual([
      ['c', 1, 'w2'], ['Mine', 2, 'w1'], ['b', 2, 'w1'], ['d', 3, 'w3']
    ]);
  });

  it('asks when both devices rearranged the program, and uses the chosen arrangement whole', () => {
    const mine = draft(day('b', 1), day('a', 1), day('c', 2));
    const theirs = draft(day('a', 1), day('b', 1), day('c', 2), day('d', 2));
    const merge = mergeImportDrafts(base, mine, theirs, 'mine');
    expect(merge.collisions.map(item => item.key)).toEqual(['arrangement']);
    expect(names(merge.draft)).toEqual(['b', 'a', 'c']);
  });

  it('says so when a day one device removed was edited on the other', () => {
    const mine = edit(base, 'c', { name: 'Edited here' });
    const theirs = draft(day('a', 1), day('b', 1));
    const merge = mergeImportDrafts(base, mine, theirs);
    expect(merge.collisions).toHaveLength(1);
    expect(merge.collisions[0].label).toContain('Edited here');
    expect(names(merge.draft)).toEqual(['a', 'b']);
    expect(names(mergeImportDrafts(base, mine, theirs, 'mine').draft)).toEqual(['a', 'b', 'Edited here']);
  });

  it('keeps changes to different exercises of one day, and asks only about the same exercise', () => {
    const two = [exercise('x1', 'Squat'), exercise('x2', 'Row')];
    const start = edit(base, 'a', { exercises: two });
    const mine = edit(start, 'a', { exercises: [{ ...two[0], notes: 'Mine' }, two[1], exercise('x3', 'Curl')] });
    const theirs = edit(start, 'a', { name: 'Theirs', exercises: [two[0], { ...two[1], notes: 'Theirs' }] });
    const merge = mergeImportDrafts(start, mine, theirs);
    expect(merge.collisions).toEqual([]);
    expect(merge.draft.workouts[0].name).toBe('Theirs');
    expect(merge.draft.workouts[0].exercises.map(item => [item.sourceName, item.notes])).toEqual([['Squat', 'Mine'], ['Row', 'Theirs'], ['Curl', null]]);

    const clash = mergeImportDrafts(start, mine, edit(start, 'a', { exercises: [{ ...two[0], notes: 'Other' }, two[1]] }), 'mine');
    expect(clash.collisions).toEqual([{ key: 'x1', label: 'Week 1 · a · Squat' }]);
    expect(clash.draft.workouts[0].exercises.map(item => item.notes)).toEqual(['Mine', null, null]);
  });

  it('never fills a rest day with exercises from the other device', () => {
    const mine = edit(base, 'a', { isRestDay: true, exercises: [], name: 'Rest day' });
    const theirs = edit(base, 'a', { exercises: [exercise('a-x', 'Dips')] });
    const merge = mergeImportDrafts(base, mine, theirs, 'mine');
    expect(merge.collisions).toHaveLength(1);
    expect(merge.draft.workouts[0]).toMatchObject({ isRestDay: true, exercises: [] });
  });

  it('is not confused by week and block ids each device generated for itself', () => {
    const legacy = draft(...base.workouts.map(item => ({ ...item, weekId: null, blockId: null })));
    const relabelled = draft(...base.workouts.map(item => ({ ...item, weekId: `other-${item.weekId}`, blockId: 'other' })));
    const merge = mergeImportDrafts(relabelled, edit(base, 'a', { name: 'Mine' }), relabelled);
    expect(merge.collisions).toEqual([]);
    expect(names(merge.draft)).toEqual(['Mine', 'b', 'c']);
    expect(mergeImportDrafts(legacy, base, legacy).collisions).toEqual([]);
  });

  it('merges the program name and the answers kept as written', () => {
    const mine = { ...base, programName: 'Renamed' };
    const theirs = { ...base, keptIssues: ['rep_technique_conflict:a:-'] };
    const merge = mergeImportDrafts(base, mine, theirs);
    expect(merge.draft).toMatchObject({ programName: 'Renamed', keptIssues: ['rep_technique_conflict:a:-'] });
    expect(mergeImportDrafts(base, mine, { ...base, programName: 'Other' }).collisions.map(item => item.key)).toEqual(['name']);
  });
});
