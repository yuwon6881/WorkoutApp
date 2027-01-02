import { expect, it, describe, vi } from 'vitest';
import { parseReadCacheKey, ViewReadCache } from './viewReadCache';
import type { ReadCachePersistence, StoredReadEntry } from './persistentReadCache';

function memoryPersistence(): ReadCachePersistence & { rows: Map<string, StoredReadEntry>; cleared: Array<string | undefined> } {
  const rows = new Map<string, StoredReadEntry>();
  const cleared: Array<string | undefined> = [];
  return {
    rows,
    cleared,
    async loadAccount(accountId: string) {
      return [...rows.values()].filter(row => row.accountId === accountId);
    },
    async put(entry) {
      rows.set(`${entry.accountId}\u0000${entry.key}`, {
        ...entry,
        id: `${entry.accountId}\u0000${entry.key}`,
        schema: 1
      });
    },
    async delete(accountId: string, key: string) {
      rows.delete(`${accountId}\u0000${key}`);
    },
    async rewrite(accountId: string, change: (key: string, value: unknown) => unknown) {
      for (const [id, row] of rows) {
        if (row.accountId !== accountId) continue;
        const value = change(row.key, row.value);
        if (value === undefined) rows.delete(id);
        else rows.set(id, { ...row, value });
      }
    },
    async clear(accountId?: string) {
      cleared.push(accountId);
      if (!accountId) { rows.clear(); return; }
      for (const [id, row] of rows) if (row.accountId === accountId) rows.delete(id);
    }
  };
}

describe('ViewReadCache', () => {
  it('goes over saved reads by name, in memory and on the device, for the account in use only', async () => {
    const persistence = memoryPersistence();
    const cache = new ViewReadCache(persistence);
    await cache.hydrate('a');
    cache.set('a:history', 1, ['x', 'y']);
    cache.set('["a",{"history":1}]:insight:bench', 1, 'figures');
    cache.set('a:resource:catalog', 1, 'exercises');
    cache.set('b:history', 1, ['x']);
    cache.rewrite((name, value) => name.startsWith('insight:') ? undefined : name === 'history' ? (value as string[]).filter(item => item !== 'x') : value);
    expect(cache.get('a:history', 1)).toEqual(['y']);
    expect(cache.getStale('["a",{"history":2}]:insight:bench')).toBeUndefined();
    expect(cache.get('a:resource:catalog', 1)).toBe('exercises');
    expect([...persistence.rows.values()].map(row => [row.key, row.value])).toEqual([
      ['a:history', ['y']], ['a:resource:catalog', 'exercises'], ['b:history', ['x']]
    ]);
  });

  it('separates accounts and versions and retires all snapshots on sign-out', () => {
    const persistence = memoryPersistence();
    const cache = new ViewReadCache(persistence);
    cache.set('a:history', 'v1', { sessions: ['a'] });
    expect(cache.get('b:history', 'v1')).toBeUndefined();
    expect(cache.get('a:history', 'v2')).toBeUndefined();
    expect(cache.get('a:history', 'v1')).toEqual({ sessions: ['a'] });
    expect(cache.fresh('a:history', 'v1', Date.now() + 31_000)).toBe(false);
    cache.reset();
    expect(cache.get('a:history', 'v1')).toBeUndefined();
    expect(persistence.rows.size).toBe(0);
  });

  it('parses direct and JSON-scoped keys into account-isolated logical keys', () => {
    expect(parseReadCacheKey('acc-1:history')).toEqual({ accountId: 'acc-1', logicalKey: 'acc-1:history' });
    expect(parseReadCacheKey('["acc-1",{"history":"h1"}]:template:tpl-1')).toEqual({
      accountId: 'acc-1',
      logicalKey: 'acc-1:template:tpl-1'
    });
    expect(parseReadCacheKey('unscoped')).toBeNull();
  });

  it('shows the small reads as soon as they are here, and counts as complete once the large ones are too', async () => {
    const row = (key: string, value: unknown): StoredReadEntry => ({ id: key, accountId: 'a', key, version: 'v1', value, savedAt: 1, schema: 1 });
    let finish!: (rows: StoredReadEntry[]) => void;
    const loads = vi.fn();
    const cache = new ViewReadCache({ ...memoryPersistence(), loadAccount: (_account, _now, first) => {
      loads();
      first?.([row('a:history', 'recent')]);
      return new Promise(resolve => { finish = resolve; });
    } });
    const seen = vi.fn();
    cache.subscribe(seen);
    const whole = cache.hydrate('a');
    expect(cache.getStale('a:history')).toBe('recent');
    expect(seen).toHaveBeenCalledTimes(1);
    expect(cache.hydrate('a')).toBe(whole);
    finish([row('a:history', 'recent'), row('a:resource:catalog', 'library')]);
    await whole;
    expect(cache.getStale('a:resource:catalog')).toBe('library');
    await cache.hydrate('a');
    expect(loads).toHaveBeenCalledTimes(1);
  });

  it('persists entries, hydrates them on cold start, supports stale reads across versions, and notifies subscribers', async () => {
    const persistence = memoryPersistence();
    const writer = new ViewReadCache(persistence);
    const oldScope = JSON.stringify(['acc-1', { history: 'h1' }]);
    const newScope = JSON.stringify(['acc-1', { history: 'h2' }]);

    writer.set(`${oldScope}:template:tpl-1`, 1, { id: 'tpl-1', name: 'Upper A' }, { now: 1000 });
    writer.set('acc-1:history', 'h1', { total: 3, sessions: [] }, { now: 1000 });
    writer.set('acc-2:history', 'h9', { total: 9, sessions: [] }, { now: 1000 });

    const reader = new ViewReadCache(persistence);
    const listener = vi.fn();
    const unsubscribe = reader.subscribe(listener);

    await reader.hydrate('acc-1');
    unsubscribe();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(reader.get(`${oldScope}:template:tpl-1`, 1)).toEqual({ id: 'tpl-1', name: 'Upper A' });
    // Stale lookup bridges generation changes for the same account without leaking across accounts.
    expect(reader.getStale(`${newScope}:template:tpl-1`)).toEqual({ id: 'tpl-1', name: 'Upper A' });
    expect(reader.getStale('acc-1:history')).toEqual({ total: 3, sessions: [] });
    expect(reader.getStale('acc-2:history')).toBeUndefined();
  });

  it('shows hydrated snapshots at once but never counts them as fresh until a live read replaces them', async () => {
    const persistence = memoryPersistence();
    const writer = new ViewReadCache(persistence);
    const now = Date.now();
    writer.set('acc-1:insight:e1', 'h1', { points: [] }, { now });
    expect(writer.fresh('acc-1:insight:e1', 'h1', now + 1_000)).toBe(true);

    const reader = new ViewReadCache(persistence);
    await reader.hydrate('acc-1');
    expect(reader.get('acc-1:insight:e1', 'h1')).toEqual({ points: [] });
    expect(reader.fresh('acc-1:insight:e1', 'h1', now + 1_000)).toBe(false);

    reader.set('acc-1:insight:e1', 'h1', { points: [1] }, { now: now + 2_000 });
    expect(reader.fresh('acc-1:insight:e1', 'h1', now + 3_000)).toBe(true);
  });

  it('deletes individual entries from both memory and persistence', () => {
    const persistence = memoryPersistence();
    const cache = new ViewReadCache(persistence);
    cache.set('acc-1:session:s-1', 1, { id: 's-1' });
    expect(persistence.rows.size).toBe(1);
    cache.delete('acc-1:session:s-1');
    expect(cache.getStale('acc-1:session:s-1')).toBeUndefined();
    expect(persistence.rows.size).toBe(0);
  });
});
