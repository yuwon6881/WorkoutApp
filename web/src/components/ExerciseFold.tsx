import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import type { DraftSet, SetPrescription } from '../types';
import { plannedSetsLine } from '../lib/nextWorkoutPlan';
import { exerciseRestLabel } from '../lib/training';
import { MuscleThumb } from './MuscleThumb';
import { Button } from './ui/Button';
import './ExerciseFold.css';

/// An exercise's heading in the day and workout editors: one line saying what is planned, which opens
/// the exercise for editing and folds it again. The same button stays in place either way, so focus
/// and the reader's place survive the change.
export function ExerciseFold({ name, muscle, sets, restSeconds, timed = false, badge, status, edited = false, open, onToggle }: {
  name: string;
  muscle: string | null;
  sets: readonly (SetPrescription | DraftSet)[];
  restSeconds: number | null;
  timed?: boolean;
  /** Takes the muscle picture's place, for a superset position. */
  badge?: ReactNode;
  /** What needs attention, such as a movement not linked to the library. */
  status?: ReactNode;
  edited?: boolean;
  open: boolean;
  onToggle: (trigger: HTMLElement) => void;
}) {
  const rest = restSeconds === null ? null : exerciseRestLabel(restSeconds);
  return (
    <Button presentation="plain" className="exercise-fold" aria-expanded={open} onClick={event => onToggle(event.currentTarget)}>
      {badge ?? <MuscleThumb muscle={muscle ?? ''} shade={1} aspect={1} className="exercise-fold-thumb" />}
      <span className="exercise-fold-text">
        <strong className="iex-name">{name}</strong>
        <span className="exercise-fold-plan">
          <span>{plannedSetsLine(sets, timed)}</span>
          {rest && <span>{rest}</span>}
        </span>
        {status}
      </span>
      {edited && <span className="exercise-fold-edited">Edited</span>}
      <ChevronDown size={18} className="exercise-fold-chevron" aria-hidden="true" />
    </Button>
  );
}
