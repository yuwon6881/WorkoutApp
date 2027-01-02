export type StoredReadEntry<T = unknown> = {
  id: string;
  accountId: string;
  key: string;
  version: unknown;
  value: T;
  savedAt: number;
  schema: number;
};

export interface ReadCachePersistence {
  /** What was saved for the account. The small reads Overview is drawn from come first, through `first`, when given. */
  loadAccount(accountId: string, now?: number, first?: (entries: StoredReadEntry[]) => void): Promise<StoredReadEntry[]>;
  put(entry: Omit<StoredReadEntry, 'id' | 'schema'>): Promise<void>;
  delete(accountId: string, key: string): Promise<void>;
  /** The same value keeps an entry, another replaces it, and undefined deletes it. */
  rewrite(accountId: string, change: (key: string, value: unknown) => unknown): Promise<void>;
  clear(accountId?: string): Promise<void>;
}

const DB_NAME = 'workout-read-cache';
const DB_VERSION = 1;
const STORE_NAME = 'entries';
const ACCOUNT_INDEX = 'byAccount';
export const READ_CACHE_SCHEMA = 1;
export const READ_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const READ_CACHE_MAX_ENTRIES = 160;

let database: Promise<IDBDatabase | null> | null = null;

function entryId(accountId: string, key: string): string {
  return `${accountId}\u0000${key}`;
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) return Promise.resolve(null);
  if (database) return database;
  database = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex(ACCOUNT_INDEX, 'accountId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open read cache storage.'));
    request.onblocked = () => reject(new Error('Read cache storage is busy in another tab.'));
  }).catch(() => {
    database = null;
    return null;
  });
  return database;
}

function isValidEntry(candidate: unknown, accountId: string, now: number): candidate is StoredReadEntry {
  if (!candidate || typeof candidate !== 'object') return false;
  const entry = candidate as Partial<StoredReadEntry>;
  return entry.schema === READ_CACHE_SCHEMA
    && entry.accountId === accountId
    && typeof entry.key === 'string'
    && typeof entry.savedAt === 'number'
    && entry.savedAt <= now + 60_000
    && now - entry.savedAt <= READ_CACHE_MAX_AGE_MS;
}

/** Whole workouts and the exercise and program lists: most of what is saved, and nothing the first screen needs. */
const LARGE = /:(?:session|resource):/;

const settled = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function isSerializableVersion(version: unknown): boolean {
  return version === null || version === undefined || typeof version === 'string' || typeof version === 'number' || typeof version === 'boolean';
}

async function trimAccountEntries(db: IDBDatabase, accountId: string): Promise<void> {
  const tx = db.transaction(STORE_NAME, 'readwrite');
  const index = tx.objectStore(STORE_NAME).index(ACCOUNT_INDEX);
  const entries = await new Promise<StoredReadEntry[]>((resolve, reject) => {
    const request = index.getAll(IDBKeyRange.only(accountId));
    request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result as StoredReadEntry[] : []);
    request.onerror = () => reject(request.error);
  });
  if (entries.length <= READ_CACHE_MAX_ENTRIES) return;
  entries.sort((a, b) => (a.savedAt ?? 0) - (b.savedAt ?? 0));
  const excess = entries.length - READ_CACHE_MAX_ENTRIES;
  const store = tx.objectStore(STORE_NAME);
  for (let i = 0; i < excess; i++) store.delete(entries[i].id);
}

let writesSinceTrim = 0;

/**
 * Best-effort account-scoped IndexedDB persistence for read-only view snapshots.
 * Failures never interrupt online behavior: storage is an accelerator and offline reader,
 * while the server remains authoritative for all mutations.
 */
export const indexedDbReadCache: ReadCachePersistence = {
  async loadAccount(accountId: string, now = Date.now(), first?: (entries: StoredReadEntry[]) => void): Promise<StoredReadEntry[]> {
    try {
      const db = await openDatabase();
      if (!db) return [];
      const store = () => db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME);
      const read = async (keys: IDBValidKey[]) => {
        const from = store();
        const rows = await Promise.all(keys.map(key => settled<unknown>(from.get(key))));
        return rows.filter(entry => isValidEntry(entry, accountId, now));
      };
      const keys = await settled(store().index(ACCOUNT_INDEX).getAllKeys(IDBKeyRange.only(accountId)));
      const large = (key: IDBValidKey) => LARGE.test(String(key));
      const small = await read(keys.filter(key => !large(key)));
      first?.(small);
      return [...small, ...await read(keys.filter(large))];
    } catch {
      return [];
    }
  },

  async put(entry: Omit<StoredReadEntry, 'id' | 'schema'>): Promise<void> {
    if (!entry.accountId || !isSerializableVersion(entry.version)) return;
    try {
      const db = await openDatabase();
      if (!db) return;
      const record: StoredReadEntry = {
        ...entry,
        id: entryId(entry.accountId, entry.key),
        schema: READ_CACHE_SCHEMA
      };
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      writesSinceTrim++;
      if (writesSinceTrim >= 20) {
        writesSinceTrim = 0;
        void trimAccountEntries(db, entry.accountId).catch(() => undefined);
      }
    } catch {
      // Quota or private browsing restrictions fall back to memory-only caching.
    }
  },

  async delete(accountId: string, key: string): Promise<void> {
    if (!accountId) return;
    try {
      const db = await openDatabase();
      if (!db) return;
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(entryId(accountId, key));
    } catch {
      // Best-effort cleanup.
    }
  },

  async rewrite(accountId: string, change: (key: string, value: unknown) => unknown): Promise<void> {
    try {
      const db = await openDatabase();
      if (!db) return;
      const store = db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME);
      for (const entry of await settled(store.index(ACCOUNT_INDEX).getAll(IDBKeyRange.only(accountId))) as StoredReadEntry[]) {
        const value = change(entry.key, entry.value);
        if (value === undefined) store.delete(entry.id);
        else if (value !== entry.value) store.put({ ...entry, value });
      }
    } catch {
      // Best-effort cleanup.
    }
  },

  async clear(accountId?: string): Promise<void> {
    try {
      const db = await openDatabase();
      if (!db) return;
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (!accountId) {
        store.clear();
        return;
      }
      const index = store.index(ACCOUNT_INDEX);
      const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
        const request = index.getAllKeys(IDBKeyRange.only(accountId));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const key of keys) store.delete(key);
    } catch {
      // Best-effort cleanup.
    }
  }
};
