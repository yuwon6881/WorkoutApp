import { describe, expect, it } from 'vitest';
import { restAfterTick } from './restAfterTick';

const press = { logging: true, startsRest: false, warmup: false, itsOwnRest: false };

describe('what a press on a tick does to the rest', () => {
  it('starts the set\'s own rest', () => {
    expect(restAfterTick({ ...press, startsRest: true })).toBe('start');
  });

  it('ends a running rest at a superset handoff, but not for a warm-up', () => {
    expect(restAfterTick(press)).toBe('end');
    expect(restAfterTick({ ...press, warmup: true })).toBe('keep');
  });

  it('takes back only the rest the same set started', () => {
    expect(restAfterTick({ ...press, logging: false, itsOwnRest: true })).toBe('end');
    expect(restAfterTick({ ...press, logging: false })).toBe('keep');
  });
});
