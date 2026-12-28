import type { LoggedSet, SetPrescription } from '../types';
import type { CopiedLoadsLog } from './emptyLoadFill';
import type { FilledInputs } from './liveAdjustmentAim';

/** A set input the lifter typed into. Typing is what makes it theirs, not whether the value happens
 * to differ from what the app filled, so a lifter who types the suggested weight keeps it. */
export type ManualField = 'weightKg' | 'reps' | 'rpe' | 'rir';
export type ManualFieldsLog = Map<string, Set<ManualField>>;

/** Original targets saved when switching to or from AMRAP, restored verbatim when switching back. */
export type PriorAmrapTargets = {
  direction?: 'fromNonAmrap' | 'fromAmrap';
  targetRpe: SetPrescription['targetRpe'];
  rir?: SetPrescription['rir'];
  rpeSource?: SetPrescription['rpeSource'];
  repsText?: SetPrescription['repsText'];
  repMin?: SetPrescription['repMin'];
  repMax?: SetPrescription['repMax'];
  repsSource?: SetPrescription['repsSource'];
  notes?: SetPrescription['notes'];
  originIndex?: number;
};
export type AmrapTargetsLog = Map<string, PriorAmrapTargets>;

/** Who wrote each pending set's inputs: the live adjustment's last fill, a load copied from an
 * earlier set, the lifter, or targets remembered before switching to AMRAP. `results` holds, by
 * exercise, the logged sets this device last aimed from (`otherDeviceResults.ts`). Kept with the
 * workout's device recovery so a restart keeps it. */
export type FillProvenance = {
  filled: Map<string, FilledInputs>; copied: CopiedLoadsLog; manual: ManualFieldsLog; amrap: AmrapTargetsLog; results: Map<string, string>;
};
export type StoredFillProvenance = {
  filled: Record<string, FilledInputs>;
  copied: Record<string, number>;
  manual: Record<string, ManualField[]>;
  amrap?: Record<string, PriorAmrapTargets>;
  results?: Record<string, string>;
};

const FIELDS: ManualField[] = ['weightKg', 'reps', 'rpe', 'rir'];

export const emptyProvenance = (): FillProvenance =>
  ({ filled: new Map(), copied: new Map(), manual: new Map(), amrap: new Map(), results: new Map() });

/** A typed edit (not a log or untick, which carry the set's values with them) marks its fields. */
export function markTyped(manual: ManualFieldsLog, setId: string, patch: Partial<LoggedSet>): void {
  if ('done' in patch) return;
  const typed = FIELDS.filter(field => field in patch);
  if (!typed.length) return;
  manual.set(setId, new Set([...(manual.get(setId) ?? []), ...typed]));
}

export const typedLoadOrReps = (manual: ManualFieldsLog, setId: string) =>
  manual.get(setId)?.has('weightKg') === true || manual.get(setId)?.has('reps') === true;
export const typedEffort = (manual: ManualFieldsLog, setId: string) =>
  manual.get(setId)?.has('rpe') === true || manual.get(setId)?.has('rir') === true;

const kept = <T>(entries: Iterable<[string, T]>, setIds: Set<string>) =>
  Object.fromEntries([...entries].filter(([id]) => setIds.has(id)));

export function storedProvenance(log: FillProvenance, setIds: Set<string>): StoredFillProvenance {
  const amrap = kept(log.amrap, setIds);
  return {
    filled: kept(log.filled, setIds),
    copied: kept(log.copied, setIds),
    manual: kept([...log.manual].map(([id, fields]) => [id, [...fields]] as [string, ManualField[]]), setIds),
    ...(Object.keys(amrap).length ? { amrap } : {}),
    ...(log.results.size ? { results: Object.fromEntries(log.results) } : {})
  };
}

export function restoredProvenance(stored: StoredFillProvenance | undefined, setIds: Set<string>): FillProvenance {
  if (!stored) return emptyProvenance();
  const entries = <T>(record: Record<string, T> | undefined) => Object.entries(record ?? {}).filter(([id]) => setIds.has(id));
  return {
    filled: new Map(entries(stored.filled)),
    copied: new Map(entries(stored.copied)),
    manual: new Map(entries(stored.manual).map(([id, fields]) => [id, new Set(fields.filter(field => FIELDS.includes(field)))])),
    amrap: new Map(entries(stored.amrap)),
    results: new Map(Object.entries(stored.results ?? {}))
  };
}
