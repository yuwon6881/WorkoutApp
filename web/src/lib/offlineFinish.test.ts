import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RestMutationInput, Session } from '../types';
import type { SetPatch, WorkoutOperation, WorkoutRecoveryRecord } from './workoutRecovery';

// The device copy as a plain map, and a server that applies the real rules: a revision per change,
// sets logged in order, and nothing accepted once the workout is over.
const stored = new Map<string, WorkoutRecoveryRecord>();
const server = vi.hoisted(() => ({ session: null as unknown as Session, calls: [] as string[], onCall: null as null | (() => void | Promise<void>) }));

vi.mock('./recoveryStorage', () => ({
  getRecoveryStorage: () => ({
    get: async (accountId: string) => structuredClone(stored.get(accountId) ?? null),
    put: async (record: WorkoutRecoveryRecord) => { stored.set(record.accountId, structuredClone(record)); },
    delete: async (accountId: string) => { stored.delete(accountId); },
    getLastAccountId: async () => null,
    setLastAccountId: async () => undefined
  })
}));

vi.mock('./api', () => {
  class ApiError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
    get conflict() { return this.status === 409; }
    get offline() { return this.status === 0; }
  }
  const change = async (name: string, revision: number, apply: (next: Session) => void) => {
    server.calls.push(name);
    await server.onCall?.();
    if (!server.session.active) throw new ApiError('This workout is already saved to your history.', 409);
    if (revision !== server.session.revision) throw new ApiError('This changed on another device.', 409);
    const next = structuredClone(server.session);
    apply(next);
    next.revision++;
    server.session = next;
    return structuredClone(next);
  };
  const rests = (next: Session, rest?: RestMutationInput) => {
    if (rest) next.rest = { generation: rest.generation ?? null, status: 'running' } as Session['rest'];
  };
  return {
    ApiError,
    api: {
      getWorkout: vi.fn(async () => structuredClone(server.session)),
      patchWorkoutSet: vi.fn((_id: string, setId: string, input: SetPatch & { revision: number; rest?: RestMutationInput }) =>
        change('set', input.revision, next => {
          const sets = next.exercises.find(exercise => exercise.sets.some(set => set.id === setId))!.sets;
          const index = sets.findIndex(set => set.id === setId);
          if (input.done && sets.slice(0, index).some(set => !set.done)) throw new ApiError('Log the earlier set first.', 400);
          const { revision: _revision, rest, ...values } = input;
          delete (values as { mutationId?: string }).mutationId;
          Object.assign(sets[index], values);
          rests(next, rest);
        })),
      saveWorkout: vi.fn((_id: string, input: { revision: number; note: string; exercises: Array<{ id: string; note: string; sets: SetPatch[] }> }) =>
        change('save', input.revision, next => {
          next.note = input.note;
          next.exercises = next.exercises.map((exercise, index) => ({ ...exercise, note: input.exercises[index].note,
            sets: input.exercises[index].sets.map((set, position) => ({ position, ...set })) as Session['exercises'][number]['sets'] }));
        })),
      mutateWorkoutRest: vi.fn((_id: string, input: RestMutationInput & { revision: number }) =>
        change('rest', input.revision, next => rests(next, input))),
      pauseWorkout: vi.fn((_id: string, input: { revision: number; occurredAt: string }) =>
        change('pause', input.revision, next => { next.pausedAt = input.occurredAt; })),
      resumeWorkout: vi.fn((_id: string, input: { revision: number; occurredAt: string }) =>
        change('resume', input.revision, next => {
          next.pausedSeconds = (next.pausedSeconds ?? 0) + (Date.parse(input.occurredAt) - Date.parse(next.pausedAt!)) / 1000;
          next.pausedAt = null;
        })),
      finishWorkout: vi.fn((_id: string, input: { revision: number; finishedAt: string }) =>
        change('finish', input.revision, next => { next.active = false; next.finishedAt = input.finishedAt; }))
    }
  };
});

const { enqueueFinish, enqueueSave, enqueueSetEdits, enqueueTiming, getRecovery, startRecovery } = await import('./workoutRecovery');
const { drainWorkoutOutbox } = await import('./workoutOutbox');
const { reconcileReopenedWorkout } = await import('./launchRecovery');
const { foldBacklog } = await import('./workoutBacklog');

const account = { id: 'account', displayName: 'Lifter' };
const preferences = { unit: 'kg' as const, theme: 'dark' as const, restAlerts: false };
const EXERCISES = 4;
const SETS = 3;
const FINISHED_AT = '2026-12-25T02:54:00.000Z';

const opened = (): Session => ({
  id: 'workout-1', templateId: 'day-1', programId: null, name: 'Deadlift Test', note: '', active: true,
  startedAt: '2026-12-25T01:52:00.000Z', finishedAt: null, pausedAt: null, pausedSeconds: 0, revision: 1,
  exercises: Array.from({ length: EXERCISES }, (_, exercise) => ({
    id: `exercise-${exercise}`, exerciseId: `catalog-${exercise}`, name: `Exercise ${exercise}`, position: exercise, note: '',
    prescription: [], sequenceGroup: '', substitutions: [], progression: null,
    sets: Array.from({ length: SETS }, (_set, position) => ({
      id: `set-${exercise}-${position}`, position, weightKg: 60, reps: 8, rpe: null, rir: null, durationSeconds: null, done: false, warmup: false, resistanceMode: 'external' as const
    }))
  })),
  volumeKg: null, completedSets: 0, warmupSets: 0
});

const allSets = (session: Session) => session.exercises.flatMap(exercise => exercise.sets);
const doneCount = (session: Session) => allSets(session).filter(set => set.done).length;

function withSetDone(session: Session, setId: string): Session {
  const next = structuredClone(session);
  Object.assign(allSets(next).find(set => set.id === setId)!, { done: true, rir: '2', rpe: 8 });
  return next;
}

/** Trains the whole workout with no server: a note on the first exercise, then every set with its rest. */
async function trainOffline(): Promise<Session> {
  let draft = opened();
  draft.exercises[0].note = 'Belt on the last set';
  await enqueueSave(account.id, draft, { activeIndex: 0 });
  for (const set of allSets(draft)) {
    draft = withSetDone(draft, set.id);
    await enqueueSetEdits(account.id, draft, { activeIndex: 0 },
      { revision: 1, action: 'start', seconds: 90, generation: `rest-${set.id}`, occurredAt: '2026-12-25T02:00:00.000Z' }, undefined, set.id);
  }
  return draft;
}

async function finishOffline(draft: Session): Promise<void> {
  await enqueueSave(account.id, draft, { activeIndex: 3 });
  await enqueueFinish(account.id, FINISHED_AT, draft);
}

/** Sends the queue, from the server's copy as this device last read it. */
async function send(lastRead = server.session) {
  const seen = { finished: null as Session | null, conflict: null as Session | null };
  let held = structuredClone(lastRead);
  await drainWorkoutOutbox(account.id, 'workout-1', () => held, {
    onSaved: saved => { held = saved; },
    onFollowed: remote => { held = remote; },
    onFinished: saved => { seen.finished = saved; },
    onConflict: (_record, remote) => { seen.conflict = remote; }
  }).catch(() => undefined);
  return seen;
}

beforeEach(async () => {
  stored.clear();
  server.session = opened();
  server.calls = [];
  server.onCall = null;
  await startRecovery({ accountId: account.id, displayName: account.displayName, sessionId: 'workout-1',
    draft: opened(), serverSession: opened(), preferences, activeIndex: 0 });
});

describe('a workout trained and finished without the server', () => {
  // On 2026-12-25 an hour offline came to about 200 requests, one after the other. The app was closed
  // before the last of them, so the last sets and the finish never arrived.
  it('queues each set once, though a note is waiting too', async () => {
    await trainOffline();

    const { operations } = (await getRecovery(account.id))!;
    expect(operations.length).toBeLessThanOrEqual(EXERCISES * SETS + 1);
  });

  it('reaches the server whole in a few requests', async () => {
    await finishOffline(await trainOffline());

    const { finished } = await send();

    expect(server.calls.length).toBeLessThanOrEqual(3);
    expect(finished).toMatchObject({ active: false, finishedAt: FINISHED_AT });
    expect(doneCount(server.session)).toBe(EXERCISES * SETS);
    expect(server.session.exercises[0].note).toBe('Belt on the last set');
    expect(await getRecovery(account.id)).toBeNull();
  });

  it('is not held back by a launch answer older than what it has already sent', async () => {
    await finishOffline(await trainOffline());
    const beforeSending = structuredClone(server.session);
    // The app is closed after the sets arrived and before the finish did.
    server.onCall = () => { if (server.calls.at(-1) === 'finish') throw new Error('closed'); };
    await send();
    server.onCall = null;
    const record = (await getRecovery(account.id))!;
    record.operations = record.operations.map(operation => ({ ...operation, revision: null }));
    stored.set(account.id, record);

    const reopened = await reconcileReopenedWorkout(record, beforeSending, account, preferences);

    expect(reopened.conflict).toBe(false);
    expect((await send()).finished).toMatchObject({ finishedAt: FINISHED_AT });
  });

  it('keeps a pause made on the way', async () => {
    const draft = await trainOffline();
    const paused = { ...draft, pausedAt: '2026-12-25T02:10:00.000Z' };
    await enqueueTiming(account.id, 'pause', '2026-12-25T02:10:00.000Z', paused);
    const resumed = { ...draft, pausedAt: null, pausedSeconds: 600 };
    await enqueueTiming(account.id, 'resume', '2026-12-25T02:20:00.000Z', resumed);
    await finishOffline(resumed);

    expect((await send()).finished).toMatchObject({ pausedSeconds: 600, pausedAt: null });
    expect(doneCount(server.session)).toBe(EXERCISES * SETS);
  });

  it('sends a queue an earlier build left behind in one go', async () => {
    const draft = await trainOffline();
    const record = (await getRecovery(account.id))!;
    const again = (operation: WorkoutOperation) => ({ ...operation, id: crypto.randomUUID() });
    record.operations = Array.from({ length: 10 }, () => record.operations.map(again)).flat();
    stored.set(account.id, record);
    await finishOffline(draft);

    expect((await send()).finished).toMatchObject({ finishedAt: FINISHED_AT });
    expect(server.calls).toEqual(['save', 'finish']);
    expect(doneCount(server.session)).toBe(EXERCISES * SETS);
  });

  it('first repeats exactly a request whose answer was lost', async () => {
    const draft = await trainOffline();
    const record = (await getRecovery(account.id))!;
    record.operations[0].revision = 1;
    stored.set(account.id, record);
    await finishOffline(draft);
    const sent = (await getRecovery(account.id))!.operations[0];

    const folded = foldBacklog((await getRecovery(account.id))!.operations, opened())!;

    expect(folded[0]).toEqual(sent);
    expect(folded.map(operation => operation.type)).toEqual([sent.type, 'save', 'finish']);
  });
});

/** The same numbers on every run, so a failing workout can be played again. */
function dice(seed: number) {
  let state = seed;
  return (sides: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(state / 65536) % sides; };
}

describe('whatever is done offline', () => {
  /** One thing a lifter does: type into a set, log or unlog in order, add or remove a set, write a note. */
  async function act(roll: (sides: number) => number, before: Session, step: number): Promise<Session> {
    const draft = structuredClone(before);
    const sets = draft.exercises[roll(EXERCISES)].sets;
    const next = sets.findIndex(set => !set.done);
    const kind = roll(10);
    if (kind === 0) draft.exercises[roll(EXERCISES)].note = `Note ${step}`;
    else if (kind === 1) sets.push({ ...sets[0], id: `added-${step}`, position: sets.length, done: false, rir: null, rpe: null });
    else if (kind === 2 && sets.length > 1 && !sets.at(-1)!.done) sets.pop();
    if (kind <= 2) { await enqueueSave(account.id, draft, { activeIndex: 0 }); return draft; }
    const last = sets.filter(set => set.done).length - 1;
    const set = kind === 3 && last >= 0 ? sets[last] : sets[next < 0 ? roll(sets.length) : next];
    if (kind === 3 && last >= 0) set.done = false;
    else if (kind <= 5) { set.weightKg = 40 + roll(60); set.reps = 1 + roll(12); }
    else set.done = true;
    const rest = set.done && kind > 5 ? { revision: 1, action: 'start' as const, seconds: 90, generation: `rest-${step}` } : undefined;
    await enqueueSetEdits(account.id, draft, { activeIndex: 0 }, rest, undefined, set.id);
    return draft;
  }

  it('ends up on the server exactly as it stands on the device', async () => {
    for (let seed = 1; seed <= 60; seed++) {
      stored.clear();
      server.session = opened();
      await startRecovery({ accountId: account.id, displayName: '', sessionId: 'workout-1', draft: opened(), serverSession: opened(), preferences, activeIndex: 0 });
      const roll = dice(seed);
      let draft = opened();
      const steps = 1 + roll(40);
      for (let step = 0; step < steps; step++) {
        draft = await act(roll, draft, step);
        // Now and then the connection is back for a while, or gives out after a few requests.
        if (roll(12) === 0) {
          let left = roll(6);
          server.onCall = () => { if (left-- <= 0) throw new Error('lost'); };
          await send();
          server.onCall = null;
        }
      }
      expect((await send()).conflict, `workout ${seed}`).toBeNull();
      const values = (session: Session) => session.exercises.map(exercise => [exercise.note, exercise.sets.map(set => [set.id, set.weightKg, set.reps, set.done])]);
      expect(values(server.session), `workout ${seed}`).toEqual(values(draft));
    }
  });
});

describe('coming back online in the middle of a workout', () => {
  it('catches the server up in one save and the rest that is running', async () => {
    const draft = await trainOffline();

    await send();

    expect(server.calls).toEqual(['save', 'rest']);
    expect(doneCount(server.session)).toBe(EXERCISES * SETS);
    expect(server.session.rest?.generation).toBe(`rest-${allSets(draft).at(-1)!.id}`);
    expect((await getRecovery(account.id))!.operations).toEqual([]);
  });

  it('still sends a few sets one by one', async () => {
    let draft = opened();
    for (const set of allSets(draft).slice(0, 2)) {
      draft = withSetDone(draft, set.id);
      await enqueueSetEdits(account.id, draft, { activeIndex: 0 });
    }

    await send();

    expect(server.calls).toEqual(['set', 'set']);
  });
});

describe('a workout finished here while another device had it open', () => {
  /** What another device did to the server's copy meanwhile. */
  function elsewhere(change: (session: Session) => void) {
    const next = structuredClone(server.session);
    change(next);
    server.session = { ...next, revision: next.revision + 1 };
  }

  it('is saved as it was finished when the other device only typed into it', async () => {
    const before = structuredClone(server.session);
    const draft = await trainOffline();
    await finishOffline(draft);
    elsewhere(session => { allSets(session)[4].reps = 5; });

    const { finished, conflict } = await send(before);

    expect(conflict).toBeNull();
    expect(finished).toMatchObject({ active: false, finishedAt: FINISHED_AT });
    expect(allSets(server.session)[4]).toMatchObject({ reps: 8, done: true });
  });

  it('is saved when the other device logged some of the same sets the same way', async () => {
    const draft = await trainOffline();
    await finishOffline(draft);
    elsewhere(session => { Object.assign(allSets(session)[0], { done: true, rir: '2', rpe: 8 }); });

    expect((await send()).finished).toMatchObject({ finishedAt: FINISHED_AT });
  });

  it('asks before leaving out a set that was logged differently there', async () => {
    const draft = await trainOffline();
    await finishOffline(draft);
    elsewhere(session => { Object.assign(allSets(session)[0], { done: true, reps: 12 }); });

    const { finished, conflict } = await send();

    expect(finished).toBeNull();
    expect(conflict).not.toBeNull();
    expect(doneCount((await getRecovery(account.id))!.draft)).toBe(EXERCISES * SETS);
  });

  it('goes out by itself on reopening when an earlier build held it for review for nothing', async () => {
    await finishOffline(await trainOffline());
    elsewhere(session => { allSets(session)[4].reps = 5; });
    stored.set(account.id, { ...(await getRecovery(account.id))!, conflict: true });

    const reopened = await reconcileReopenedWorkout((await getRecovery(account.id))!, structuredClone(server.session), account, preferences);

    expect(reopened.conflict).toBe(false);
    expect((await send()).finished).toMatchObject({ finishedAt: FINISHED_AT });
  });

  it.each([['has read that', true], ['learns it from a refusal', false]])('lets go quietly once the same sets are saved from the other device, when it %s', async (_name, knows) => {
    const before = structuredClone(server.session);
    const draft = await trainOffline();
    await finishOffline(draft);
    elsewhere(session => { session.exercises = structuredClone(draft.exercises); session.active = false; session.finishedAt = '2026-12-25T05:00:06.000Z'; });

    const { finished, conflict } = await send(knows ? server.session : before);

    expect(conflict).toBeNull();
    expect(finished).toMatchObject({ finishedAt: '2026-12-25T05:00:06.000Z' });
    expect(await getRecovery(account.id)).toBeNull();
  });

  it('asks when the workout saved from the other device has different sets', async () => {
    const draft = await trainOffline();
    await finishOffline(draft);
    elsewhere(session => {
      session.exercises = structuredClone(draft.exercises);
      allSets(session)[11].reps = 15;
      session.active = false;
    });

    expect((await send()).conflict).toMatchObject({ active: false });
    expect(await getRecovery(account.id)).toMatchObject({ conflict: true });
  });
});
