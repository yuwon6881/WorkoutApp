import { expect, it } from 'vitest';
import { formatWeeks } from './weekRanges';

it('writes week numbers the way a lifter reads them', () => {
  expect(formatWeeks([3])).toBe('Week 3');
  expect(formatWeeks([2, 1])).toBe('Weeks 1 and 2');
  expect(formatWeeks([1, 2, 3, 4, 2])).toBe('Weeks 1–4');
  expect(formatWeeks([7, 1, 3, 5, 6])).toBe('Weeks 1, 3 and 5–7');
});
