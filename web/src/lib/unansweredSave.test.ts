import { describe, expect, it, vi } from 'vitest';
import type { Program, ProgramEditInput } from '../types';
import { ApiError } from './api';
import { daysInOrder, draftToProgramEdit } from './programEditLocks';
import { baseDraft, day } from './programEditFixtures';
import { continuedFrom, mayBeStored, settleSave, type UnansweredSave } from './unansweredSave';

const known = new Set(baseDraft().workouts.map(item => item.lineId));
const withNewDay = { ...baseDraft(), workouts: [...baseDraft().workouts, day('new-line', 1)] };
const lost: UnansweredSave = {
  input: draftToProgramEdit(withNewDay, 7, known, 'first'), dayLines: daysInOrder(withNewDay).map(item => item.lineId)
};
/// The program as the server gives it back, with an id of its own for the day that was added.
const stored = (revision: number) => {
  const positions = new Map<number, number>();
  return {
    revision, workouts: daysInOrder(withNewDay).map(item => {
      const position = positions.get(item.week) ?? 0;
      positions.set(item.week, position + 1);
      return { id: item.lineId === 'new-line' ? 'stored-id' : item.lineId, week: item.week, position };
    }).reverse()
  } as unknown as Program;
};

describe('a program save whose answer was lost', () => {
  it('is only in doubt when nothing answered or the server gave way', () => {
    expect([new ApiError('', 0), new ApiError('', 502), new TypeError('x')].map(mayBeStored)).toEqual([true, true, true]);
    expect([new ApiError('', 409), new ApiError('', 422)].map(mayBeStored)).toEqual([false, false]);
  });

  it('is sent again unchanged and carried on from, naming the day it added', async () => {
    const send = vi.fn(async (_: ProgramEditInput) => stored(8));
    const saved = await settleSave(lost, send);
    expect(send).toHaveBeenCalledWith(lost.input);

    const edited = { ...withNewDay, programName: 'Renamed since' };
    const next = continuedFrom(edited, lost.dayLines, saved!);
    const input = draftToProgramEdit(next, saved!.revision, new Set(saved!.workouts.map(item => item.id)), 'second');
    expect(input.name).toBe('Renamed since');
    expect(input.revision).toBe(8);
    expect(input.days.map(item => item.id)).toEqual(daysInOrder(withNewDay).map(item => item.lineId === 'new-line' ? 'stored-id' : item.lineId));
  });

  it('keeps a day added after it as a new one', () => {
    const later = { ...withNewDay, workouts: [...withNewDay.workouts, day('later-line', 2)] };
    expect(continuedFrom(later, lost.dayLines, stored(8)).workouts.at(-1)!.lineId).toBe('later-line');
  });

  it('never carries on over a change made elsewhere since', async () => {
    await expect(settleSave(lost, async () => stored(9))).rejects.toMatchObject({ status: 409 });
    await expect(settleSave(lost, async () => { throw new ApiError('changed', 409); })).rejects.toMatchObject({ status: 409 });
  });

  it('is forgotten where the server refuses what it says, and stays in doubt while offline', async () => {
    await expect(settleSave(lost, async () => { throw new ApiError('invalid', 422); })).resolves.toBeNull();
    await expect(settleSave(lost, async () => { throw new ApiError('offline', 0); })).rejects.toMatchObject({ status: 0 });
  });
});
