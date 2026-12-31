import type { Unit } from '../types';
import { describeSource, type ExerciseLoadSettings as Settings, type LoadRule } from '../lib/exerciseLoads';
import { CardFeedback } from './ui/CardFeedback';
import { LoadRuleEditor } from './LoadRuleEditor';
import { LoadRuleEditorSkeleton } from './LoadRuleEditorSkeleton';
import { useExerciseLoadSettings } from './useExerciseLoadSettings';

/// The weight editor inside a workout's dialog. It saves on a button, since a rule changed by accident
/// mid-set would move the next suggestions; an exercise's Setup saves as you go (ExerciseWeightSetup.tsx).
/// Saving closes it at once: the workout uses the rule while the server stores it.
export function ExerciseLoadSettings({ exerciseId, unit, perSide = false, unsaved, onClose, onSave }: {
  exerciseId: string;
  unit: Unit;
  perSide?: boolean;
  /** A rule chosen here that could not be saved, to carry on from. */
  unsaved?: LoadRule | null;
  onClose: () => void;
  onSave: (settings: Settings, rule: LoadRule) => void;
}) {
  const { settings, error, reload, readKey, gymName } = useExerciseLoadSettings(exerciseId, unit);
  const inherited = settings?.inherited;
  return <>
    {error && <CardFeedback message={error} action={{ label: 'Reload settings', onClick: reload }} />}
    {!settings && !error && <LoadRuleEditorSkeleton />}
    {settings && <LoadRuleEditor key={readKey} unit={unit} name="exercise-load" perSide={perSide} unsaved={unsaved}
      rule={{ loadStepKg: settings.ownStepKg ?? null, availableLoadsKg: settings.ownAvailableLoadsKg ?? null }}
      inheritedStepKg={inherited?.stepKg} inheritedLoadsKg={inherited?.availableLoadsKg}
      note={`${gymName} · ${describeSource(settings.isCustomized ? 'exercise' : inherited?.source, inherited?.equipmentGroup)}`}
      onSubmit={rule => { onSave(settings, rule); onClose(); }} onCancel={onClose} />}
  </>;
}
