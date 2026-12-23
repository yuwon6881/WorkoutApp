import { describe, expect, it } from 'vitest';
import { recoveryWritePending, writeRecoveryMutation } from './workoutRecoveryLock';

describe('whether an edit is still on its way to this device', () => {
  it('says so from the moment the edit is made until the last one has landed', async () => {
    expect(recoveryWritePending()).toBe(false);
    let land!: () => void;
    const slow = writeRecoveryMutation('account', () => new Promise<void>(resolve => { land = resolve; }));
    const next = writeRecoveryMutation('account', async () => 'saved');
    expect(recoveryWritePending()).toBe(true);
    await new Promise(resolve => setTimeout(resolve));
    land();
    await slow;
    await expect(next).resolves.toBe('saved');
    expect(recoveryWritePending()).toBe(false);
  });

  it('does not stay pending after a save that failed', async () => {
    await expect(writeRecoveryMutation('account', () => Promise.reject(new Error('Storage is full.')))).rejects.toThrow('Storage is full.');
    expect(recoveryWritePending()).toBe(false);
  });
});
