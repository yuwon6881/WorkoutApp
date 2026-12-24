import { describe, expect, it } from 'vitest';
import { blockTitle, ownBlockName, renumberBlockNames } from './blockNames';
import type { Week } from './programDraftWeeks';

const weeks = (...blocks: [id: string, name: string][]): Week[] => blocks.map(([blockId, block], index) => ({
  week: index + 1, sourceWeek: index + 1, weekId: `w${index}`, blockId, block, days: [], phases: [], pages: []
}));
const names = (list: Week[]) => list.map(week => week.block);
const free = () => false;

describe('block names', () => {
  it('shows a name only where it says more than the block\'s number', () => {
    expect(['Block 2', 'Program', '', ' Accumulation '].map(ownBlockName)).toEqual(['', '', '', 'Accumulation']);
    expect(blockTitle(1, 'Block 2')).toBe('Block 1');
    expect(blockTitle(3, 'Peak')).toBe('Block 3 · Peak');
  });

  it('numbers moved blocks by where they stand and leaves names of their own alone', () => {
    expect(names(renumberBlockNames(weeks(['b', 'Block 2'], ['b', 'Block 2'], ['a', 'Block 1'], ['c', 'Peak'], ['d', 'Block 9']), free)))
      .toEqual(['Block 1', 'Block 1', 'Block 2', 'Peak', 'Block 4']);
  });

  it('keeps a block the run has reached, and never gives two blocks one name', () => {
    const list = weeks(['a', 'Block 2'], ['b', 'Block 1'], ['c', 'Block 3']);
    expect(names(renumberBlockNames(list, block => block.id === 'a'))).toEqual(['Block 2', 'Block 4', 'Block 3']);
  });
});
