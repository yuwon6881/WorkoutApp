import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkoutRecoveryRecord } from './workoutRecovery';
import type { Session } from '../types';

const nativeMocks = vi.hoisted(() => ({
  nativeGetRecovery: vi.fn(),
  nativeSaveRecovery: vi.fn(),
  nativeDeleteRecovery: vi.fn(),
  nativeGetLastAccountId: vi.fn(),
  nativeSetLastAccountId: vi.fn(),
  isNative: vi.fn(() => false)
}));

vi.mock('./platform', () => ({
  isNative: nativeMocks.isNative
}));

vi.mock('./nativeBridge', () => ({
  nativeGetRecovery: nativeMocks.nativeGetRecovery,
  nativeSaveRecovery: nativeMocks.nativeSaveRecovery,
  nativeDeleteRecovery: nativeMocks.nativeDeleteRecovery,
  nativeGetLastAccountId: nativeMocks.nativeGetLastAccountId,
  nativeSetLastAccountId: nativeMocks.nativeSetLastAccountId,
}));

import {
  IndexedDbRecoveryStorage,
  NativeRecoveryStorage,
  getRecoveryStorage
} from './recoveryStorage';

const session: Session = {
  id: 'workout-1', templateId: null, programId: null, name: 'Workout', note: '', active: true,
  startedAt: '2026-09-28T08:00:00.000Z', finishedAt: null, pausedAt: null, pausedSeconds: 0, revision: 1,
  exercises: [], volumeKg: null, completedSets: 0, warmupSets: 0
};

const sampleRecord: WorkoutRecoveryRecord = {
  schemaVersion: 1,
  accountId: 'account-1',
  displayName: 'User',
  sessionId: 'workout-1',
  draft: session,
  serverSession: session,
  preferences: { unit: 'kg', theme: 'dark', restAlerts: false },
  activeIndex: 0,
  conflict: false,
  operations: [],
  rest: null,
  updatedAt: '2026-09-28T08:00:00.000Z'
};

describe('recoveryStorage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nativeMocks.isNative.mockReturnValue(false);
  });

  describe('NativeRecoveryStorage', () => {
    it('delegates put and delete to native bridge', async () => {
      const storage = new NativeRecoveryStorage();
      nativeMocks.nativeSaveRecovery.mockResolvedValueOnce(undefined);
      nativeMocks.nativeDeleteRecovery.mockResolvedValueOnce(undefined);

      await storage.put(sampleRecord);
      expect(nativeMocks.nativeSaveRecovery).toHaveBeenCalledWith('account-1', 'workout-1', JSON.stringify(sampleRecord));

      await storage.delete('account-1');
      expect(nativeMocks.nativeDeleteRecovery).toHaveBeenCalledWith('account-1');
    });

    it('delegates get and validates schema from native bridge JSON', async () => {
      const storage = new NativeRecoveryStorage();
      nativeMocks.nativeGetRecovery.mockResolvedValueOnce(JSON.stringify(sampleRecord));

      const result = await storage.get('account-1');
      expect(result).toEqual(sampleRecord);
      expect(nativeMocks.nativeGetRecovery).toHaveBeenCalledWith('account-1');
    });

    it('returns null on invalid or corrupted JSON from native bridge', async () => {
      const storage = new NativeRecoveryStorage();
      nativeMocks.nativeGetRecovery.mockResolvedValueOnce('invalid json');
      expect(await storage.get('account-1')).toBeNull();

      nativeMocks.nativeGetRecovery.mockResolvedValueOnce(JSON.stringify({ ...sampleRecord, schemaVersion: 999 }));
      expect(await storage.get('account-1')).toBeNull();

      nativeMocks.nativeGetRecovery.mockResolvedValueOnce(JSON.stringify({ ...sampleRecord, accountId: 'wrong-account' }));
      expect(await storage.get('account-1')).toBeNull();

      nativeMocks.nativeGetRecovery.mockResolvedValueOnce(null);
      expect(await storage.get('account-1')).toBeNull();
    });

    it('delegates last account id operations', async () => {
      const storage = new NativeRecoveryStorage();
      nativeMocks.nativeGetLastAccountId.mockResolvedValueOnce('account-1');
      nativeMocks.nativeSetLastAccountId.mockResolvedValueOnce(undefined);

      expect(await storage.getLastAccountId()).toBe('account-1');
      await storage.setLastAccountId('account-2');
      expect(nativeMocks.nativeSetLastAccountId).toHaveBeenCalledWith('account-2');
    });
  });

  describe('getRecoveryStorage', () => {
    it('uses native storage only inside the Android app', () => {
      nativeMocks.isNative.mockReturnValue(false);
      const webStorage = getRecoveryStorage();
      expect(webStorage).toBeInstanceOf(IndexedDbRecoveryStorage);

      nativeMocks.isNative.mockReturnValue(true);
      const nativeStorage = getRecoveryStorage();
      expect(nativeStorage).toBeInstanceOf(NativeRecoveryStorage);
    });
  });
});
