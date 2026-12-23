import { describe, expect, it } from 'vitest';
import { importIssueTitle } from './importIssueCopy';

describe('import issue titles', () => {
  it('names a known issue in plain words instead of its code', () => {
    const title = importIssueTitle('working_set_instruction_conflict', 'The note describes working set 3, but the table prints 2 working sets.');
    expect(title).toBe('The note and the set count disagree');
  });

  it('heads an unknown issue with the first sentence of its message', () => {
    expect(importIssueTitle('something_new', 'A new check found a problem. More detail follows.')).toBe('A new check found a problem');
    expect(importIssueTitle('something_new', '')).toBe('Check this item');
  });
});
