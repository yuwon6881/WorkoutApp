import { describe, expect, it } from 'vitest';
import type { Program, ProgramDraft, ProgramEditInput } from '../types';
import { ApiError } from './api';
import { newProgramSave } from './newProgramSave';
import { baseDraft, day } from './programEditFixtures';
import { daysInOrder } from './programEditLocks';

type Sent = { kind: 'create'; id: string; name: string } | { kind: 'edit'; input: ProgramEditInput };

/// A server that stores each request once, as the real one does, and can lose the answer to the next.
function server() {
  const programs: Program[] = [];
  const answers = new Map<string, { program: Program; details: string }>();
  const sent: Sent[] = [];
  let loses: 'answer' | 'request' | null = null;
  let refuses: ApiError | null = null;

  const answer = async (id: string, details: string, store: () => Program): Promise<Program> => {
    const losing = loses;
    loses = null;
    if (losing === 'request') throw new ApiError('offline', 0);
    if (refuses) { const refusal = refuses; refuses = null; throw refusal; }
    const earlier = answers.get(id);
    if (earlier && earlier.details !== details) throw new ApiError('This change was already saved with different details.', 409);
    const program = earlier?.program ?? store();
    answers.set(id, { program, details });
    if (losing === 'answer') throw new ApiError('offline', 0);
    return program;
  };
  const daysOf = (days: { week: number }[], id: (index: number) => string) => {
    const positions = new Map<number, number>();
    return days.map((item, index) => {
      const position = positions.get(item.week) ?? 0;
      positions.set(item.week, position + 1);
      return { id: id(index), week: item.week, position };
    });
  };
  return {
    programs, sent,
    lose: (what: 'answer' | 'request') => { loses = what; },
    refuse: (failure: ApiError) => { refuses = failure; },
    create: (draft: ProgramDraft, id: string) => {
      sent.push({ kind: 'create', id, name: draft.programName });
      return answer(id, JSON.stringify(draft), () => {
        const program = { id: `program-${programs.length + 1}`, name: draft.programName, revision: 1,
          workouts: daysOf(daysInOrder(draft), index => `stored-${index}`) } as unknown as Program;
        programs.push(program);
        return program;
      });
    },
    edit: (programId: string, input: ProgramEditInput) => {
      sent.push({ kind: 'edit', input });
      return answer(input.idempotencyId!, JSON.stringify([input.name, input.days]), () => {
        const at = programs.findIndex(item => item.id === programId);
        if (programs[at].revision !== input.revision) throw new ApiError('changed', 409);
        programs[at] = { ...programs[at], name: input.name, revision: input.revision + 1,
          workouts: daysOf(input.days, index => input.days[index].id ?? `added-${index}`) } as unknown as Program;
        return programs[at];
      });
    }
  };
}

const saver = (api: ReturnType<typeof server>) => {
  let next = 0;
  return newProgramSave(api, () => `request-${next += 1}`);
};
const first = baseDraft();
const renamed: ProgramDraft = { ...first, programName: 'Renamed' };

describe('saving a program built in the browser', () => {
  it('opens the program it already created when the answer was lost', async () => {
    const api = server();
    const save = saver(api);
    api.lose('answer');
    await expect(save(first)).rejects.toMatchObject({ status: 0 });
    await save(first);
    expect(api.programs).toHaveLength(1);
    expect(api.sent.map(item => item.kind === 'create' && item.id)).toEqual(['request-1', 'request-1']);
  });

  it.each(['answer', 'request'] as const)('saves later changes onto one program when the %s was lost', async lost => {
    const api = server();
    const save = saver(api);
    api.lose(lost);
    await expect(save(first)).rejects.toMatchObject({ status: 0 });
    const withDay = { ...renamed, workouts: [...renamed.workouts, day('new-line', 1)] };
    await save(withDay);
    expect(api.programs).toHaveLength(1);
    expect(api.programs[0]).toMatchObject({ name: 'Renamed' });
    const edit = api.sent.at(-1)!;
    expect(edit.kind === 'edit' && edit.input.days.filter(item => item.id === null)).toHaveLength(1);
    expect(api.programs[0].workouts).toHaveLength(first.workouts.length + 1);
  });

  it('carries on when the answer to those changes is lost too', async () => {
    const api = server();
    const save = saver(api);
    api.lose('answer');
    await expect(save(first)).rejects.toThrow();
    const withDay = { ...renamed, workouts: [...renamed.workouts, day('new-line', 1)] };
    // The create settles; the changes are stored but their answer is lost.
    const settle = api.create;
    api.create = async (...args) => { const program = await settle(...args); api.lose('answer'); return program; };
    const save2 = newProgramSave({ create: (...args) => api.create(...args), edit: api.edit });
    api.lose('answer');
    await expect(save2(first)).rejects.toThrow();
    await expect(save2(withDay)).rejects.toMatchObject({ status: 0 });
    await save2(withDay);
    const again = { ...withDay, programName: 'Renamed again' };
    await save2(again);
    const made = api.programs.at(-1)!;
    expect(made.name).toBe('Renamed again');
    expect(made.workouts).toHaveLength(first.workouts.length + 1);
  });

  it('starts afresh after a refusal, which stored nothing', async () => {
    const api = server();
    const save = saver(api);
    api.refuse(new ApiError('Choose an exercise.', 422));
    await expect(save(first)).rejects.toMatchObject({ status: 422 });
    await save(renamed);
    expect(api.programs.map(item => item.name)).toEqual(['Renamed']);
    expect(api.sent.every(item => item.kind === 'create')).toBe(true);
  });
});
