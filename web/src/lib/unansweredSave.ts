import type { Program, ProgramDraft, ProgramEditInput } from '../types';
import { ApiError } from './api';

/// A program save whose answer never came back, so it may or may not have been stored: what was
/// sent, and the draft day each sent day was.
export type UnansweredSave = { input: ProgramEditInput; dayLines: string[] };

/// Whether a failed save may still have been stored: nothing answered, or the server gave way.
/// A refusal is an answer, and it stored nothing.
export const mayBeStored = (failure: unknown): boolean =>
  !(failure instanceof ApiError) || failure.offline || failure.status >= 500;

/// Finds out what became of a save by sending it again, which stores it once however often it
/// arrives. Gives the program as that save left it, or null where the save is refused and so never
/// was stored. A program that has moved on past it was changed elsewhere, and is a conflict.
export async function settleSave(
  unanswered: UnansweredSave, send: (input: ProgramEditInput) => Promise<Program>
): Promise<Program | null> {
  try {
    const saved = await send(unanswered.input);
    if (saved.revision > unanswered.input.revision + 1)
      throw new ApiError('This program changed on another device. Refresh and try again.', 409);
    return saved;
  } catch (failure) {
    if (failure instanceof ApiError && !failure.conflict && !failure.signedOut && !mayBeStored(failure)) return null;
    throw failure;
  }
}

/// The draft carried on from a save that did land, given the draft days it sent in order. Days that
/// save added have an identity now, so the next one names them instead of adding them again.
export function continuedFrom(draft: ProgramDraft, dayLines: string[], saved: Program): ProgramDraft {
  const stored = [...saved.workouts].sort((left, right) => left.week - right.week || left.position - right.position);
  const ids = new Map(dayLines.map((line, index) => [line, stored[index]?.id ?? line]));
  return { ...draft, workouts: draft.workouts.map(day => ({ ...day, lineId: ids.get(day.lineId) ?? day.lineId })) };
}
