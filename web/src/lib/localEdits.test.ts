import { describe, expect, it, vi } from 'vitest';
import type { Bootstrap } from '../types';
import { LocalEdits } from './localEdits';

const data = (over: object = {}) => ({ gym: 'home', templates: ['one'], nextWorkout: 'push', ...over }) as unknown as Bootstrap;

describe('LocalEdits', () => {
  it('keeps a gym chosen while an older launch answer was on its way, and takes the rest from it', () => {
    const edits = new LocalEdits();
    const keep = edits.begin();
    const shown = edits.note(data(), data({ gym: 'hotel' }));
    const answer = data({ gym: 'home', nextWorkout: 'pull' });
    keep(answer, shown);
    expect(answer).toMatchObject({ gym: 'hotel', nextWorkout: 'pull' });
  });
  it('takes the whole answer when nothing was changed since it was asked for', () => {
    const edits = new LocalEdits();
    const shown = edits.note(data(), data({ gym: 'hotel' }));
    const answer = data({ gym: 'work' });
    edits.begin()(answer, shown);
    expect(answer.gym).toBe('work');
  });
  it('asks again for a list that was changed here while it was being read', async () => {
    const edits = new LocalEdits();
    const before = data();
    const read = vi.fn(async () => ['one', 'two'])
      .mockImplementationOnce(async () => { edits.note(before, { ...before, templates: [] }); return ['one']; });
    expect(await edits.settled('templates', read)).toEqual(['one', 'two']);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
