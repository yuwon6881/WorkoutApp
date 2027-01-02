import { indexedDbReadCache, READ_CACHE_MAX_ENTRIES, type ReadCachePersistence, type StoredReadEntry } from './persistentReadCache';

export type ReadCacheSnapshot<T = unknown> = {
  version: unknown;
  value: T;
  at: number;
  /** Read from device storage on this page load; shown at once but always revalidated once. */
  hydrated?: boolean;
};

type ParsedKey = {
  accountId: string;
  logicalKey: string;
};

/**
 * Extracts the owning account and a version-independent logical key from either a
 * direct account-prefixed key (`acc-1:history`) or a JSON-scoped key (`["acc-1",{...}]:template:t1`).
 */
export function parseReadCacheKey(key: string): ParsedKey | null {
  if (!key) return null;
  if (key.startsWith('[')) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = 0; i < key.length; i++) {
      const ch = key[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '[') depth++;
      else if (ch === ']') {
        depth--;
        if (depth === 0) {
          if (key[i + 1] !== ':') return null;
          try {
            const parsed = JSON.parse(key.slice(0, i + 1)) as unknown;
            if (!Array.isArray(parsed) || typeof parsed[0] !== 'string' || !parsed[0]) return null;
            const accountId = parsed[0];
            const suffix = key.slice(i + 2);
            return suffix ? { accountId, logicalKey: `${accountId}:${suffix}` } : null;
          } catch {
            return null;
          }
        }
      }
    }
    return null;
  }
  const colon = key.indexOf(':');
  if (colon <= 0) return null;
  const accountId = key.slice(0, colon);
  return { accountId, logicalKey: key };
}

/**
 * Account-scoped read cache backed by memory and best-effort IndexedDB persistence.
 * Cold starts hydrate cached views immediately (stale-while-revalidate), while mutations
 * remain server-authoritative and sign-out/account switches clear both memory and disk.
 */
export class ViewReadCache {
  private values = new Map<string, ReadCacheSnapshot>();
  private byLogicalKey = new Map<string, ReadCacheSnapshot>();
  private listeners = new Set<() => void>();
  private revision = 0;
  private activeAccountId: string | null = null;
  private hydratedAccountId: string | null = null;
  private hydratePromise: Promise<void> | null = null;

  constructor(private readonly persistence: ReadCachePersistence = indexedDbReadCache) {}

  get<T>(key: string, version: unknown): T | undefined {
    const snapshot = this.values.get(key);
    return snapshot && snapshot.version === version ? snapshot.value as T : undefined;
  }

  /** Returns the latest cached snapshot for this account's key even if its version changed. */
  getStale<T>(key: string): T | undefined {
    const exact = this.values.get(key);
    if (exact) return exact.value as T;
    const parsed = parseReadCacheKey(key);
    if (!parsed) return undefined;
    const fallback = this.byLogicalKey.get(parsed.logicalKey);
    return fallback ? fallback.value as T : undefined;
  }

  /** Returns the latest snapshot metadata for this account's key, if present. */
  getEntry<T>(key: string): ReadCacheSnapshot<T> | undefined {
    const exact = this.values.get(key);
    if (exact) return exact as ReadCacheSnapshot<T>;
    const parsed = parseReadCacheKey(key);
    if (!parsed) return undefined;
    return this.byLogicalKey.get(parsed.logicalKey) as ReadCacheSnapshot<T> | undefined;
  }

  fresh(key: string, version: unknown, now = Date.now()): boolean {
    const snapshot = this.values.get(key);
    return Boolean(snapshot && !snapshot.hydrated && snapshot.version === version && now - snapshot.at < 30_000);
  }

  set<T>(key: string, version: unknown, value: T, options?: { persist?: boolean; now?: number }) {
    const now = options?.now ?? Date.now();
    const snapshot: ReadCacheSnapshot = { version, value, at: now };
    this.values.delete(key);
    this.values.set(key, snapshot);
    if (this.values.size > READ_CACHE_MAX_ENTRIES) {
      this.values.delete(this.values.keys().next().value!);
    }
    const parsed = parseReadCacheKey(key);
    if (parsed) {
      this.byLogicalKey.delete(parsed.logicalKey);
      this.byLogicalKey.set(parsed.logicalKey, snapshot);
      if (this.byLogicalKey.size > READ_CACHE_MAX_ENTRIES) {
        this.byLogicalKey.delete(this.byLogicalKey.keys().next().value!);
      }
      if (options?.persist !== false) {
        void this.persistence.put({
          accountId: parsed.accountId,
          key,
          version,
          value,
          savedAt: now
        });
      }
    }
  }

  delete(key: string) {
    this.values.delete(key);
    const parsed = parseReadCacheKey(key);
    if (parsed) {
      this.byLogicalKey.delete(parsed.logicalKey);
      void this.persistence.delete(parsed.accountId, key);
    }
  }

  hydrate(accountId: string): Promise<void> {
    if (!accountId) return Promise.resolve();
    if (this.hydratedAccountId === accountId && this.activeAccountId === accountId) return Promise.resolve();
    if (this.activeAccountId === accountId && this.hydratePromise) return this.hydratePromise;

    this.activeAccountId = accountId;
    const take = (entries: StoredReadEntry[]) => {
      if (this.activeAccountId !== accountId) return;
      // Load oldest first so newest entries win in logical-key fallback and LRU order.
      const ordered = [...entries].sort((a, b) => a.savedAt - b.savedAt);
      let changed = false;
      for (const entry of ordered) {
        const existing = this.values.get(entry.key);
        if (existing && existing.at >= entry.savedAt) continue;
        const snapshot: ReadCacheSnapshot = { version: entry.version, value: entry.value, at: entry.savedAt, hydrated: true };
        this.values.delete(entry.key);
        this.values.set(entry.key, snapshot);
        const parsed = parseReadCacheKey(entry.key);
        if (parsed) {
          const existingLogical = this.byLogicalKey.get(parsed.logicalKey);
          if (!existingLogical || existingLogical.at <= entry.savedAt) {
            this.byLogicalKey.delete(parsed.logicalKey);
            this.byLogicalKey.set(parsed.logicalKey, snapshot);
          }
        }
        changed = true;
      }
      while (this.values.size > READ_CACHE_MAX_ENTRIES) this.values.delete(this.values.keys().next().value!);
      while (this.byLogicalKey.size > READ_CACHE_MAX_ENTRIES) this.byLogicalKey.delete(this.byLogicalKey.keys().next().value!);
      if (changed) this.notify();
    };
    const promise = this.persistence.loadAccount(accountId, undefined, take).then(entries => {
      take(entries);
      if (this.activeAccountId === accountId) this.hydratedAccountId = accountId;
    }).catch(() => {
      if (this.activeAccountId === accountId) this.hydratedAccountId = accountId;
    }).finally(() => {
      if (this.hydratePromise === promise) this.hydratePromise = null;
    });
    this.hydratePromise = promise;
    return promise;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  getRevision(): number {
    return this.revision;
  }

  private notify() {
    this.revision++;
    for (const listener of this.listeners) listener();
  }

  /** Goes over every saved read by its name without the account: the same value keeps it, another replaces it,
      and undefined forgets it, on this device too. */
  rewrite(change: (name: string, value: unknown) => unknown) {
    const gone = (key: string, value: unknown) => {
      const parsed = parseReadCacheKey(key);
      return parsed ? change(parsed.logicalKey.slice(parsed.accountId.length + 1), value) : value;
    };
    for (const held of [this.values, this.byLogicalKey]) for (const [key, snapshot] of [...held]) {
      const value = gone(key, snapshot.value);
      if (value === snapshot.value) continue;
      if (value === undefined) held.delete(key);
      else held.set(key, { ...snapshot, value });
    }
    if (this.activeAccountId) void this.persistence.rewrite(this.activeAccountId, gone);
    this.notify();
  }

  reset(options?: { accountId?: string; clearDisk?: boolean }) {
    this.values.clear();
    this.byLogicalKey.clear();
    this.hydratedAccountId = null;
    this.hydratePromise = null;
    if (!options?.accountId) this.activeAccountId = null;
    if (options?.clearDisk !== false) {
      void this.persistence.clear(options?.accountId);
    }
    this.notify();
  }
}

export const viewReadCache = new ViewReadCache();
