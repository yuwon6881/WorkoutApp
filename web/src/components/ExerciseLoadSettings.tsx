import { useState } from 'react';
import type { Unit } from '../types';
import { api, ApiError } from '../lib/api';
import { describeLoad, describeSource, type ExerciseLoadSettings as Settings, type LoadRule } from '../lib/exerciseLoads';
import { CardFeedback } from './ui/CardFeedback';
import { LoadRuleEditor } from './LoadRuleEditor';
import { LoadRuleEditorSkeleton } from './LoadRuleEditorSkeleton';
import { useExerciseLoadSettings } from './useExerciseLoadSettings';

/// The weight editor inside a workout's dialog. It saves on a button, since a rule changed by accident
/// mid-set would move the next suggestions; an exercise's Setup saves as you go (ExerciseWeightSetup.tsx).
export function ExerciseLoadSettings({ exerciseId, unit, perSide = false, onClose, onChanged }: {
  exerciseId: string;
  unit: Unit;
  perSide?: boolean;
  onClose: () => void;
  onChanged?: (settings: Settings) => void | Promise<void>;
}) {
  const { settings, error, reload, readKey, gymName } = useExerciseLoadSettings(exerciseId, unit);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const message = failure || error;

  async function save(rule: LoadRule) {
    if (!settings || busy) return;
    setBusy(true);
    setFailure('');
    try {
      await onChanged?.(await api.saveExerciseLoadSettings(exerciseId, {
        ...rule, revision: settings.revision, unit, gymProfileId: settings.gymProfileId
      }));
      onClose();
    } catch (reason) {
      setFailure(reason instanceof ApiError ? reason.message : 'Could not save weight settings. Please retry.');
      setBusy(false);
    }
  }

  const inherited = settings?.inherited;
  return <>
    {message && <CardFeedback message={message}
      action={{ label: 'Reload settings', onClick: () => { setFailure(''); reload(); }, disabled: busy }} />}
    {!settings && !message && <LoadRuleEditorSkeleton />}
    {settings && <p className="muted">Weight settings for {gymName}.</p>}
    {settings && <LoadRuleEditor key={readKey} unit={unit} name="exercise-load" busy={busy} perSide={perSide}
      rule={{ loadStepKg: settings.ownStepKg ?? null, availableLoadsKg: settings.ownAvailableLoadsKg ?? null }}
      inheritedStepKg={inherited?.stepKg} inheritedLoadsKg={inherited?.availableLoadsKg}
      inheritText={inherited
        ? `${describeSource(inherited.source, inherited.equipmentGroup)}: ${describeLoad(inherited.stepKg, inherited.availableLoadsKg, unit)}.`
        : undefined}
      onSubmit={rule => void save(rule)} onCancel={onClose} />}
  </>;
}
