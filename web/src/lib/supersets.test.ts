import { describe, expect, it } from 'vitest';
import { adjacentSupersets, getSupersetGroup, isSuperset, getSupersetPartners, moveLine, pairExercises, pairLines, removeLine, supersetLayout, unlinkExercise } from './supersets';

describe('supersets logic', () => {
  it('extracts superset group correctly', () => {
    expect(getSupersetGroup('A1')).toBe('A');
    expect(getSupersetGroup('b2')).toBe('B');
    expect(getSupersetGroup('C')).toBe('C');
    expect(getSupersetGroup('')).toBe('');
    expect(getSupersetGroup(null)).toBe('');
    expect(getSupersetGroup(undefined)).toBe('');
  });

  it('determines if exercise is in a superset', () => {
    expect(isSuperset('A1')).toBe(true);
    expect(isSuperset('')).toBe(false);
    expect(isSuperset(null)).toBe(false);
  });

  it("edits an editor's rows by line and leaves no partner paired with nothing", () => {
    const rows = ['1', '2', '3'].map(lineId => ({ lineId, sequenceGroup: '', notes: lineId }));
    const paired = pairLines(rows, '1', '2');
    expect(paired).toEqual([{ lineId: '1', sequenceGroup: 'A1', notes: '1' }, { lineId: '2', sequenceGroup: 'A2', notes: '2' }, rows[2]]);
    expect(adjacentSupersets(paired).map(run => run.map(row => row.lineId))).toEqual([['1', '2'], ['3']]);
    expect(removeLine(paired, '1')).toEqual([{ lineId: '2', sequenceGroup: '', notes: '2' }, rows[2]]);
  });

  it('keeps neighbours of different supersets, and partners that are apart, in their own runs', () => {
    const rows = ['A1', 'A2', 'B1', '', 'B2'].map(sequenceGroup => ({ sequenceGroup }));
    expect(adjacentSupersets(rows).map(run => run.length)).toEqual([2, 1, 1, 1]);
  });

  it('pairs two unlinked exercises into group A', () => {
    const exercises = [
      { id: '1', sequenceGroup: '' },
      { id: '2', sequenceGroup: '' },
      { id: '3', sequenceGroup: '' }
    ];

    const result = pairExercises(exercises, '1', '3');
    expect(result[0].sequenceGroup).toBe('A1');
    expect(result[1].sequenceGroup).toBe('');
    expect(result[2].sequenceGroup).toBe('A2');
  });

  it('pairs an unlinked exercise into an existing group', () => {
    const exercises = [
      { id: '1', sequenceGroup: 'A1' },
      { id: '2', sequenceGroup: 'A2' },
      { id: '3', sequenceGroup: '' }
    ];

    const result = pairExercises(exercises, '1', '3');
    expect(result[0].sequenceGroup).toBe('A1');
    expect(result[1].sequenceGroup).toBe('A2');
    expect(result[2].sequenceGroup).toBe('A3');
  });

  it('allocates next unused letter when pairing new group', () => {
    const exercises = [
      { id: '1', sequenceGroup: 'A1' },
      { id: '2', sequenceGroup: 'A2' },
      { id: '3', sequenceGroup: '' },
      { id: '4', sequenceGroup: '' }
    ];

    const result = pairExercises(exercises, '3', '4');
    expect(result[0].sequenceGroup).toBe('A1');
    expect(result[1].sequenceGroup).toBe('A2');
    expect(result[2].sequenceGroup).toBe('B1');
    expect(result[3].sequenceGroup).toBe('B2');
  });

  it('finds superset partners', () => {
    const exercises = [
      { id: '1', sequenceGroup: 'A1' },
      { id: '2', sequenceGroup: 'A2' },
      { id: '3', sequenceGroup: 'B1' }
    ];

    const partners = getSupersetPartners('1', exercises);
    expect(partners.map(p => p.id)).toEqual(['2']);
  });

  it('unlinks an exercise and clears orphan partner when only 1 remains', () => {
    const exercises = [
      { id: '1', sequenceGroup: 'A1' },
      { id: '2', sequenceGroup: 'A2' },
      { id: '3', sequenceGroup: '' }
    ];

    const result = unlinkExercise(exercises, '1');
    expect(result[0].sequenceGroup).toBe('');
    expect(result[1].sequenceGroup).toBe(''); // cleared because only 1 remained
  });

  it('unlinks an exercise and renumbers when 2 or more partners remain', () => {
    const exercises = [
      { id: '1', sequenceGroup: 'A1' },
      { id: '2', sequenceGroup: 'A2' },
      { id: '3', sequenceGroup: 'A3' }
    ];

    const result = unlinkExercise(exercises, '1');
    expect(result[0].sequenceGroup).toBe('');
    expect(result[1].sequenceGroup).toBe('A1');
    expect(result[2].sequenceGroup).toBe('A2');
  });
});

describe('supersetLayout', () => {
  const rows = (...groups: string[]) => groups.map((sequenceGroup, index) => ({ id: `e${index}`, sequenceGroup }));

  it('numbers each exercise within its group and sizes the group', () => {
    const layout = supersetLayout(rows('A1', 'A2', '', 'B1', 'B2', 'B3'));
    expect(layout.get('e0')).toMatchObject({ group: 'A', position: 1, size: 2 });
    expect(layout.get('e1')).toMatchObject({ group: 'A', position: 2, size: 2 });
    expect(layout.has('e2')).toBe(false);
    expect(layout.get('e5')).toMatchObject({ group: 'B', position: 3, size: 3 });
  });

  it('ignores a group with a single exercise', () => {
    expect(supersetLayout(rows('A1', '', 'B1')).size).toBe(0);
  });
});

describe('regrouping supersets', () => {
  const rows = (...groups: string[]) => groups.map((sequenceGroup, index) => ({ id: String(index + 1), lineId: String(index + 1), sequenceGroup }));
  const groups = (list: { sequenceGroup: string }[]) => list.map(row => row.sequenceGroup);

  it('ends the superset a partner leaves when only one exercise stays in it', () => {
    expect(groups(pairExercises(rows('A1', 'A2', 'B1', 'B2'), '1', '3'))).toEqual(['A1', 'A2', 'A3', '']);
  });

  it('closes the gap in a larger superset a partner leaves', () => {
    expect(groups(pairExercises(rows('A1', 'A2', 'B1', 'B2', 'B3'), '1', '3'))).toEqual(['A1', 'A2', 'A3', 'B1', 'B2']);
  });

  it('gives every pair of a long workout its own name', () => {
    let list = rows(...Array.from({ length: 40 }, () => ''));
    for (let index = 0; index < 40; index += 2) list = pairExercises(list, String(index + 1), String(index + 2));
    expect(new Set(groups(list)).size).toBe(40);
    expect(adjacentSupersets(list)).toHaveLength(20);
  });

  it('moves an exercise and numbers its superset in the new order', () => {
    expect(moveLine(rows('A1', 'A2', ''), '2', -1).map(row => [row.lineId, row.sequenceGroup])).toEqual([['2', 'A1'], ['1', 'A2'], ['3', '']]);
    expect(moveLine(rows('A1', 'A2', ''), '2', 1).map(row => [row.lineId, row.sequenceGroup])).toEqual([['1', 'A1'], ['3', ''], ['2', 'A2']]);
    const ends = rows('', '');
    expect(moveLine(ends, '1', -1)).toBe(ends);
    expect(moveLine(ends, '2', 1)).toBe(ends);
  });
});
