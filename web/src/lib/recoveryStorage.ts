import type { WorkoutRecoveryRecord } from './workoutRecovery';
import { isNative } from './platform';

export interface RecoveryStorage {
  get(accountId: string): Promise<WorkoutRecoveryRecord | null>;
  put(record: WorkoutRecoveryRecord): Promise<void>;
  delete(accountId: string): Promise<void>;
  getLastAccountId(): Promise<string | null>;
  setLastAccountId(accountId: string | null): Promise<void>;
}

const DB_NAME = 'workout-recovery';
const DB_VERSION = 1;
const STORE_NAME = 'active-sessions';
const META_STORE = 'metadata';
const LAST_ACCOUNT_KEY = 'last-account';

let database: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (database) return database;
  database = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('This environment does not provide local workout storage.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'accountId' });
      if (!db.objectStoreNames.contains(META_STORE)) db.createObjectStore(META_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local workout storage.'));
    request.onblocked = () => reject(new Error('Local workout storage is busy in another tab.'));
  }).catch(error => {
    database = null;
    throw error;
  });
  return database;
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not save this workout on the device.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Local workout save was interrupted.'));
  });
}

function validateRecord(value: unknown, accountId: string): WorkoutRecoveryRecord | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as WorkoutRecoveryRecord;
  if (
    record.schemaVersion !== 1 ||
    record.accountId !== accountId ||
    !record.sessionId ||
    record.draft?.id !== record.sessionId ||
    record.serverSession?.id !== record.sessionId ||
    !Array.isArray(record.operations)
  ) return null;
  return record;
}

export class IndexedDbRecoveryStorage implements RecoveryStorage {
  async get(accountId: string): Promise<WorkoutRecoveryRecord | null> {
    const db = await openDatabase();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const done = transactionDone(tx);
    void done.catch(() => undefined);
    const result = await new Promise<WorkoutRecoveryRecord | null>((resolve, reject) => {
      const request = tx.objectStore(STORE_NAME).get(accountId);
      request.onsuccess = () => resolve(validateRecord(request.result, accountId));
      request.onerror = () => reject(request.error ?? new Error('Could not read the saved workout.'));
    });
    await done;
    return result;
  }

  async put(record: WorkoutRecoveryRecord): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction([STORE_NAME, META_STORE], 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.objectStore(META_STORE).put(record.accountId, LAST_ACCOUNT_KEY);
    await transactionDone(tx);
  }

  async delete(accountId: string): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(accountId);
    await transactionDone(tx);
  }

  async getLastAccountId(): Promise<string | null> {
    const db = await openDatabase();
    const tx = db.transaction(META_STORE, 'readonly');
    const done = transactionDone(tx);
    void done.catch(() => undefined);
    const accountId = await new Promise<string | null>((resolve, reject) => {
      const request = tx.objectStore(META_STORE).get(LAST_ACCOUNT_KEY);
      request.onsuccess = () => resolve(typeof request.result === 'string' ? request.result : null);
      request.onerror = () => reject(request.error ?? new Error('Could not read the saved workout account.'));
    });
    await done;
    return accountId;
  }

  async setLastAccountId(accountId: string | null): Promise<void> {
    const db = await openDatabase();
    const tx = db.transaction(META_STORE, 'readwrite');
    const store = tx.objectStore(META_STORE);
    if (accountId) store.put(accountId, LAST_ACCOUNT_KEY);
    else store.delete(LAST_ACCOUNT_KEY);
    await transactionDone(tx);
  }

}

export class NativeRecoveryStorage implements RecoveryStorage {
  private async getBridge() {
    return import('./nativeBridge');
  }

  async get(accountId: string): Promise<WorkoutRecoveryRecord | null> {
    const bridge = await this.getBridge();
    const json = await bridge.nativeGetRecovery(accountId);
    if (!json) return null;
    try {
      const parsed = JSON.parse(json);
      return validateRecord(parsed, accountId);
    } catch {
      return null;
    }
  }

  async put(record: WorkoutRecoveryRecord): Promise<void> {
    const bridge = await this.getBridge();
    const recordJson = JSON.stringify(record);
    await bridge.nativeSaveRecovery(record.accountId, record.sessionId, recordJson);
  }

  async delete(accountId: string): Promise<void> {
    const bridge = await this.getBridge();
    await bridge.nativeDeleteRecovery(accountId);
  }

  async getLastAccountId(): Promise<string | null> {
    const bridge = await this.getBridge();
    return bridge.nativeGetLastAccountId();
  }

  async setLastAccountId(accountId: string | null): Promise<void> {
    const bridge = await this.getBridge();
    await bridge.nativeSetLastAccountId(accountId);
  }

}

let idbStorageInstance: IndexedDbRecoveryStorage | null = null;
let nativeStorageInstance: NativeRecoveryStorage | null = null;

export function getRecoveryStorage(): RecoveryStorage {
  if (isNative()) {
    if (!nativeStorageInstance) nativeStorageInstance = new NativeRecoveryStorage();
    return nativeStorageInstance;
  }
  if (!idbStorageInstance) idbStorageInstance = new IndexedDbRecoveryStorage();
  return idbStorageInstance;
}
