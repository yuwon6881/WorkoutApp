import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import type { ExerciseLoadSettings } from './exerciseLoads';
import { readLoads, readLoadsEarly, saveLoads } from './exerciseLoadReads';

const settings = (revision: number): ExerciseLoadSettings =>
  ({ loadStepKg: 2.5, availableLoadsKg: null, defaultStepKg: 2.5, isCustomized: false, revision });
const bench = { exerciseId: 'bench', unit: 'kg' as const, gymId: 'home' };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => {
  // Nothing read early in one test is left for the next.
  vi.advanceTimersByTime(60_000);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('exercise weight reads', () => {
  it('hands the dialog the read its menu started, once', async () => {
    const read = vi.spyOn(api, 'exerciseLoadSettings').mockResolvedValue(settings(1));
    readLoadsEarly(bench);
    readLoadsEarly(bench);
    expect(await readLoads(bench)).toEqual(settings(1));
    expect(read).toHaveBeenCalledTimes(1);
    await readLoads(bench);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('asks again for another gym, for an old read and after a failed one', async () => {
    const read = vi.spyOn(api, 'exerciseLoadSettings').mockResolvedValue(settings(1));
    readLoadsEarly(bench);
    await readLoads({ ...bench, gymId: 'work' });
    expect(read).toHaveBeenCalledTimes(2);
    readLoadsEarly(bench);
    vi.advanceTimersByTime(20_000);
    await readLoads(bench);
    expect(read).toHaveBeenCalledTimes(4);
    read.mockRejectedValueOnce(new Error('offline'));
    readLoadsEarly(bench);
    await vi.advanceTimersByTimeAsync(0);
    expect(await readLoads(bench)).toEqual(settings(1));
  });

  it('waits for a save on its way, so the rule it replaces is never shown again', async () => {
    let answer!: (value: ExerciseLoadSettings) => void;
    vi.spyOn(api, 'saveExerciseLoadSettings').mockReturnValue(new Promise(resolve => { answer = resolve; }));
    const read = vi.spyOn(api, 'exerciseLoadSettings').mockResolvedValue(settings(2));
    const write = saveLoads('bench', { loadStepKg: 5, availableLoadsKg: null, revision: 1, unit: 'kg' });
    const next = readLoads(bench);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).not.toHaveBeenCalled();
    answer(settings(2));
    await write;
    expect(await next).toEqual(settings(2));
  });

  it('still reads after a save that failed', async () => {
    vi.spyOn(api, 'saveExerciseLoadSettings').mockRejectedValue(new Error('refused'));
    vi.spyOn(api, 'exerciseLoadSettings').mockResolvedValue(settings(1));
    await expect(saveLoads('bench', { loadStepKg: 5, availableLoadsKg: null, revision: 1, unit: 'kg' })).rejects.toThrow('refused');
    expect(await readLoads(bench)).toEqual(settings(1));
  });
});
