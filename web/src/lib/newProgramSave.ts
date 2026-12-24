import type { Program, ProgramDraft, ProgramEditInput } from '../types';
import { daysInOrder, draftToProgramEdit } from './programEditLocks';
import { continuedFrom, mayBeStored, settleSave, type UnansweredSave } from './unansweredSave';

type Requests = {
  create: (draft: ProgramDraft, requestId: string) => Promise<Program>;
  edit: (programId: string, input: ProgramEditInput) => Promise<Program>;
};

/// Creates a program built in the browser exactly once, even when an answer is lost on the way back.
/// Asking again with the same draft repeats the request, which gives back the program it made. If the
/// draft was changed in between, that request is settled first and the changes are then saved onto the
/// program it made, so nothing is refused as already saved and no second program appears.
export function newProgramSave(requests: Requests, newId: () => string = () => crypto.randomUUID()) {
  /** A create that was sent and may have been stored. */
  let sent: { draft: ProgramDraft; id: string } | null = null;
  /** The program once an earlier create is known to have made it, and the draft days it holds in order. */
  let made: { program: Program; lines: string[] } | null = null;
  /** Changes sent onto that program that may have been stored, and the draft they were. */
  let changes: (UnansweredSave & { draft: ProgramDraft }) | null = null;

  const linesOf = (draft: ProgramDraft) => daysInOrder(draft).map(day => day.lineId);

  async function create(draft: ProgramDraft) {
    const id = sent?.id ?? newId();
    sent = { draft, id };
    try {
      await requests.create(draft, id);
    } catch (failure) {
      if (!mayBeStored(failure)) sent = null;
      throw failure;
    }
  }

  /** What became of a create whose draft has since changed: the program it made, or nothing. */
  async function settleCreate(earlier: { draft: ProgramDraft; id: string }) {
    try {
      made = { program: await requests.create(earlier.draft, earlier.id), lines: linesOf(earlier.draft) };
    } catch (failure) {
      if (mayBeStored(failure)) throw failure;
    }
    sent = null;
  }

  async function saveChanges(draft: ProgramDraft) {
    if (!made) return;
    const { id } = made.program;
    const send = (input: ProgramEditInput) => requests.edit(id, input);
    if (changes && changes.draft !== draft) {
      const saved = await settleSave(changes, send);
      if (saved) made = { program: saved, lines: changes.dayLines };
      changes = null;
    }
    if (!changes) {
      const known = new Set(made.program.workouts.map(day => day.id));
      const next = continuedFrom(draft, made.lines, made.program);
      changes = { draft, dayLines: linesOf(draft), input: draftToProgramEdit(next, made.program.revision, known, newId()) };
    }
    try {
      await send(changes.input);
    } catch (failure) {
      if (!mayBeStored(failure)) changes = null;
      throw failure;
    }
  }

  return async function save(draft: ProgramDraft): Promise<void> {
    if (sent && sent.draft !== draft) await settleCreate(sent);
    await (made ? saveChanges(draft) : create(draft));
  };
}
