import type { Unit } from '../types';
import { api } from './api';
import type { ExerciseLoadSettings, LoadRule } from './exerciseLoads';

type WeightQuestion = { exerciseId: string; unit: Unit; gymId?: string };

/// One read started a moment early, for the dialog that is likely to ask next. Anything older is
/// asked again, since the weights may have been changed elsewhere since.
const FRESH_MS = 15_000;
let early: { key: string; at: number; read: Promise<ExerciseLoadSettings> } | null = null;
const saving = new Map<string, Promise<unknown>>();

const keyOf = ({ exerciseId, unit, gymId }: WeightQuestion) => `${exerciseId}:${unit}:${gymId}`;

/// A read waits for a save still on its way, or it could answer with the rule that save replaces.
async function ask({ exerciseId, unit }: WeightQuestion, signal?: AbortSignal) {
  await saving.get(exerciseId);
  signal?.throwIfAborted();
  return api.exerciseLoadSettings(exerciseId, unit, signal);
}

/// Called as the exercise's menu opens, so its weights are usually here by the time they are chosen.
/// Gyms belong to one account, so a read kept under its gym is never shown to another.
export function readLoadsEarly(question: WeightQuestion) {
  if (!question.gymId) return;
  const key = keyOf(question);
  if (early?.key === key && Date.now() - early.at < FRESH_MS) return;
  const read = ask(question);
  early = { key, at: Date.now(), read };
  // Only the dialog reports a failure; one nobody asked about is dropped so the dialog asks for itself.
  read.catch(() => { if (early?.read === read) early = null; });
}

export function readLoads(question: WeightQuestion, signal?: AbortSignal): Promise<ExerciseLoadSettings> {
  const ready = early?.key === keyOf(question) && Date.now() - early.at < FRESH_MS ? early.read : null;
  early = null;
  return ready ?? ask(question, signal);
}

export function saveLoads(exerciseId: string, input: LoadRule & { revision: number; unit: Unit; stepUnit?: Unit; gymProfileId?: string }) {
  early = null;
  const write = api.saveExerciseLoadSettings(exerciseId, input);
  const settled = write.catch(() => undefined).finally(() => { if (saving.get(exerciseId) === settled) saving.delete(exerciseId); });
  saving.set(exerciseId, settled);
  return write;
}
