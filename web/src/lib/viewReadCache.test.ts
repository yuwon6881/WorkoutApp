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
    async clear(accountId?: string) {
      cleared.push(accountId);
      if (!accountId) { rows.clear(); return; }
      for (const [id, row] of rows) if (row.accountId === accountId) rows.delete(id);
    }
  };
}

describe('ViewReadCache', () => {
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
