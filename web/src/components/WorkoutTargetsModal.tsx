import type { ReactNode } from 'react';
import type { Preferences, SessionExercise } from '../types';
import { DEFAULT_EFFORT_TARGET, showReps, targetRirLabel } from '../lib/training';
import { previousSetSummaries, summarize } from '../lib/previousSets';
import { targetReserve } from '../lib/liveAdjustment';
import { isTimedExercise, showTimedTarget } from '../lib/setDuration';
import { setTarget } from '../lib/setTarget';
import { percentagePrescription } from '../lib/oneRepMax';
import { fixedLoadNote, loadEntryFor } from '../lib/resistanceVariant';
import { formatTargetDate, shortTargetReason } from '../lib/targetReason';
import { Figure } from './ui/Figure';
import { Modal } from './ui/Modal';
import { Skeleton } from './ui/Skeleton';
import { getRirColorClass } from './ui/RpeControl';
import { useRecentExerciseSets, type RecentSetsStatus } from './useRecentExerciseSets';
import './WorkoutTargets.css';

type TargetsProps = {
  exercise: SessionExercise;
  unit: Preferences['unit'];
  trackRir: boolean;
  onClose: () => void;
};

/// Last time's sets are read only when the targets are opened, so turning through the workout never
/// waits on history. Every set keeps a fixed-height Last time row in the same place, which shimmers
/// while the read is out and then shows the result, "No record", or that history is unavailable, so
/// nothing moves when the read arrives.
export function WorkoutTargetsModal(props: TargetsProps) {
  const recent = useRecentExerciseSets(props.exercise.exerciseId);
  const previousSets = previousSetSummaries(recent.sessions, props.exercise, props.trackRir, props.unit);
  return <WorkoutTargetsView {...props} previousSets={previousSets} previousStatus={recent.status} />;
}

/// A result from history under the target it is compared with: what it is and when, then the figures.
function ResultRow({ className, label, date, children }: { className: string; label: string; date?: string | null; children?: ReactNode }) {
  return (
    <div className={className}>
      <span className="plan-prev-head">
        {label}{date && <span className="plan-date-chip">{date}</span>}
      </span>
      {children}
    </div>
  );
}

function LastTimeRow({ value, status, date }: { value: string | null | undefined; status: RecentSetsStatus; date?: string | null }) {
  return <ResultRow className="plan-prev-row" label="Last time" date={date}>
    {status === 'loading'
      ? <Skeleton className="plan-prev-skeleton" aria-hidden="true" />
      : value
        ? <span className="plan-prev-value">{value}</span>
        : <span className="plan-prev-empty">{status === 'failed' ? 'Unavailable' : 'No record'}</span>}
  </ResultRow>;
}

/// An exercise's planned sets in full. Each set leads with its reps and effort against the load to
/// use, and what the same set read last time sits right under them, so the two compare at a glance.
/// Tempo, the reason for a change and the set's own note follow as short text.
export function WorkoutTargetsView({ exercise, unit, trackRir, previousSets, previousStatus = 'ready', onClose }: TargetsProps & {
  previousSets: Array<string | null | undefined>;
  previousStatus?: RecentSetsStatus;
}) {
  const previousLoading = previousStatus === 'loading';
  const entry = loadEntryFor(exercise);
  const loadNote = fixedLoadNote(entry);
  // Working sets are listed when there are any; each keeps its own index into the sets, so a
  // leading warm-up never shifts which set's suggestion or last result a row shows.
  const planned = exercise.prescription.map((p, setIndex) => ({ p, setIndex }));
  const isWarmup = ({ p, setIndex }: { p: SessionExercise['prescription'][number]; setIndex: number }) =>
    p.warmup || Boolean(exercise.sets[setIndex]?.warmup);
  const shown = planned.some(item => !isWarmup(item)) ? planned.filter(item => !isWarmup(item)) : planned;
  const compactBodyweightNote = exercise.loadModel === 'full_bodyweight' && (entry === 'added' || entry === 'assistance');
  const adjustedForBodyweight = shown.some(({ setIndex }) => exercise.sets[setIndex]?.suggestion?.isBodyweightAdjustment);
  return (
    <Modal title={`${exercise.name} targets`} onClose={onClose}>
      <div className="modal-body workout-plan-detail-card" aria-busy={previousLoading}>
        {previousLoading && <span className="sr-only" role="status">Loading last time's sets</span>}
        {loadNote && <p className="workout-load-hint">{loadNote}</p>}
        {compactBodyweightNote && adjustedForBodyweight && <p className="workout-load-hint">Adjusted for bodyweight.</p>}
        <ul className="plan-detail-list">
          {shown.map(({ p, setIndex }, pi) => {
            const timed = isTimedExercise(exercise);
            const warmupSet = p.warmup || Boolean(exercise.sets[setIndex]?.warmup);
            const rirLabel = timed || warmupSet ? null : targetRirLabel(p) ?? DEFAULT_EFFORT_TARGET;
            const rirVal = rirLabel ? Math.round(targetReserve(p)) : null;
            const repsRaw = timed ? showTimedTarget(p) : showReps(p);
            const repsLabel = /^\d+([–-]\d+)?$/.test(repsRaw) ? `${repsRaw} reps` : repsRaw;
            const loggedSet = exercise.sets[setIndex];
            // The same load the set row shows, so the column and this list never disagree.
            const suggestedWeight = loggedSet ? setTarget(loggedSet, p, exercise, unit, trackRir).load : null;

            const suggestion = loggedSet?.suggestion;
            const shortDate = formatTargetDate(suggestion?.sourceDate);
            const basisResult = suggestion ? summarize({
              weightKg: suggestion.previousLoadKg ?? null, reps: suggestion.previousReps ?? null,
              rir: suggestion.previousRir, rpe: suggestion.previousRpe ?? null, warmup: false
            }, exercise, unit, trackRir) : null;
            const previousValue = previousSets[setIndex];
            const basisMatchesLast = Boolean(basisResult && previousStatus === 'ready' && previousValue === basisResult);
            // Wait until last time arrives before mounting a separate Target basis row; in the common
            // case where they match, speculatively mounting and removing it makes every row below jump.
            const showBasisRow = Boolean(!previousLoading && (basisResult || shortDate) && !basisMatchesLast);
            const lastTimeDate = previousLoading
              ? (basisResult ? shortDate : null)
              : (basisMatchesLast ? shortDate : null);
            const cue = !(compactBodyweightNote && suggestion?.isBodyweightAdjustment)
              ? shortTargetReason(suggestion?.reason)
              : null;

            const percentage = percentagePrescription(p.loadText, p.notes);
            const printedLoad = p.loadText && (!suggestedWeight || percentage) ? percentage ?? p.loadText : null;
            const load = suggestedWeight ?? printedLoad;
            const details = [suggestedWeight && printedLoad, p.tempo && `Tempo ${p.tempo}`].filter(Boolean).join(' · ');

            return (
              <li key={setIndex}>
                <div className="plan-target">
                  <span className="plan-set-head">
                    <span className="plan-set-label">{warmupSet ? 'Warmup' : `Set ${pi + 1}`}</span>
                    {cue && <span className="plan-cue" title={suggestion?.reason ?? undefined}>{cue}</span>}
                  </span>
                  <span className="plan-reps">
                    {repsLabel}
                    {trackRir && rirLabel && <span className={`effort-text ${getRirColorClass(rirVal)}`}>{rirLabel}</span>}
                  </span>
                  {details && <span className="plan-details">{details}</span>}
                  {load && <Figure value={load} className="plan-load" />}
                </div>
                {showBasisRow && <ResultRow className="plan-basis-row" label="Target basis" date={shortDate}>
                  {basisResult && <span className="plan-prev-value">{basisResult}</span>}
                </ResultRow>}
                <LastTimeRow value={previousValue} status={previousStatus} date={lastTimeDate} />
                {p.notes && <p className="plan-set-note">{p.notes}</p>}
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}
