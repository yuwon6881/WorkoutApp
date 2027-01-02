import { afterEach, describe, expect, it } from 'vitest';
import { forgetClearedHistory, forgetDeletedWorkout } from './historyReads';
import { viewReadCache } from './viewReadCache';

const scope = '["acc",{"history":1}]';
function fill() {
  viewReadCache.set('acc:history', 1, { total: 2, sessions: [{ id: 's1' }, { id: 's2' }], nextBeforeAt: null, nextBeforeId: null, summaryOnly: true });
  viewReadCache.set('acc:activity:2026-12-28:2027-01-03:', 1, [{ id: 's1' }, { id: 's2' }]);
  viewReadCache.set('acc:session:s1', 1, { id: 's1' });
  viewReadCache.set('acc:session:s2', 1, { id: 's2' });
  for (const name of ['insight:bench:3m', 'last-performed', 'start-preview:day:gym', 'exercise-history:bench']) viewReadCache.set(`${scope}:${name}`, 1, name);
  for (const name of ['muscle-balance:1w:UTC', 'activity-range', 'resource:catalog', 'resource:programs']) viewReadCache.set(`acc:${name}`, 1, name);
}
afterEach(() => viewReadCache.reset());

describe('saved reads after history is deleted', () => {
  it('forgets one workout and everything worked out with it, and nothing else', () => {
    fill();
    forgetDeletedWorkout('s1');
    expect(viewReadCache.getStale('acc:history')).toMatchObject({ total: 1, sessions: [{ id: 's2' }] });
    expect(viewReadCache.getStale('acc:activity:2026-12-28:2027-01-03:')).toEqual([{ id: 's2' }]);
    expect(viewReadCache.getStale('acc:session:s1')).toBeUndefined();
    expect(viewReadCache.getStale('acc:session:s2')).toEqual({ id: 's2' });
    for (const name of ['insight:bench:3m', 'last-performed', 'start-preview:day:gym', 'exercise-history:bench'])
      expect(viewReadCache.getStale(`${scope}:${name}`)).toBeUndefined();
    expect(viewReadCache.getStale('acc:muscle-balance:1w:UTC')).toBeUndefined();
    expect(viewReadCache.getStale('acc:resource:catalog')).toBe('resource:catalog');
    expect(viewReadCache.getStale('acc:resource:programs')).toBe('resource:programs');
  });
  it('forgets every workout read once an exercise is cleared, and keeps the library', () => {
    fill();
    forgetClearedHistory();
    for (const name of ['history', 'session:s2', 'activity-range', 'muscle-balance:1w:UTC']) expect(viewReadCache.getStale(`acc:${name}`)).toBeUndefined();
    expect(viewReadCache.getStale('acc:resource:catalog')).toBe('resource:catalog');
  });
});
