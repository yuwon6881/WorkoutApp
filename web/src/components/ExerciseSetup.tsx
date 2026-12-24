import { useContext } from 'react';
import type { Exercise, Unit } from '../types';
import { canEnterPerSide } from '../lib/equipmentGroups';
import { loadAdjustable } from '../lib/exerciseLoads';
import { GymAvailabilityContext } from '../lib/gymAvailability';
import { fixedLoadNote, loadEntryFor } from '../lib/resistanceVariant';
import { weightBasisDescription } from '../lib/weightBasis';
import { ExerciseFacts } from './ExerciseFacts';
import { ExerciseGymAvailability } from './ExerciseGymAvailability';
import { ExerciseWeightSetup } from './ExerciseWeightSetup';
import './ExerciseSetup.css';

/// An exercise's Setup: what it trains, then what is true of it at the gym in use (whether it can be
/// done there and how its weight goes up), then what number to log. Every control saves as it changes.
export function ExerciseSetup({ exercise, unit, active, onChanged, notify }: {
  exercise: Exercise;
  unit: Unit;
  /** Setup is the tab on screen. */
  active: boolean;
  onChanged?: () => Promise<void> | void;
  notify?: (message: string) => void;
}) {
  const { gym } = useContext(GymAvailabilityContext);
  const adjustable = loadAdjustable(exercise);
  const logging = fixedLoadNote(loadEntryFor(exercise)) ?? (adjustable ? weightBasisDescription(exercise) : null);
  return <div className="exercise-setup">
    <ExerciseFacts exercise={exercise} full />
    {!exercise.archived && (gym || adjustable) && <div className="exercise-setup-gym">
      {gym && <h3>At {gym.active.name}</h3>}
      <ExerciseGymAvailability exerciseId={exercise.id} requires={exercise.requires} />
      {adjustable && <ExerciseWeightSetup exerciseId={exercise.id} unit={unit} perSide={canEnterPerSide(exercise)} active={active} onChanged={onChanged}
        onUnsaved={() => notify?.(`The weight steps for ${exercise.name} were not saved. Set them again in Setup.`)} />}
    </div>}
    {logging && <div className="exercise-setup-logging">
      <h3>What to log</h3>
      <p>{logging}</p>
    </div>}
  </div>;
}
