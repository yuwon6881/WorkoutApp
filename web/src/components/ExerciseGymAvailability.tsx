import { useContext, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { GymAvailabilityContext, gymAvailability, overrideFor } from '../lib/gymAvailability';
import { SettingRow } from './ui/SettingRow';
import { Switch } from './ui/Switch';
import { InlineError } from './ui/InlineError';

/// Whether the gym in use can host this exercise. The equipment list answers until the lifter says
/// otherwise: a machine the list lacks but the gym has, or one it lists that is broken or always taken.
/// Switching back to what the list says removes the exception, so the list goes on deciding.
export function ExerciseGymAvailability({ exerciseId, requires }: { exerciseId: string; requires?: readonly string[] }) {
  const { gym, apply } = useContext(GymAvailabilityContext);
  /** The answer just given, shown while it saves. */
  const [saving, setSaving] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  if (!gym || !apply) return null;
  const profile = gym.active;
  const listed = gymAvailability({ ...gym, active: { ...profile, exerciseOverrides: {} } }, exerciseId, requires);
  const available = saving ?? gymAvailability(gym, exerciseId, requires).available;
  const missing = listed.available ? '' : listed.missing.join(', ');
  const description = listed.available
    ? available ? `${profile.name} has the equipment.` : 'You marked it unavailable. Plans and workouts flag it.'
    : available ? `You marked it available. The equipment list has no ${missing}.` : `${profile.name} has no ${missing}.`;

  async function choose(next: boolean) {
    const { [exerciseId]: _previous, ...rest } = profile.exerciseOverrides;
    const override = overrideFor(next, listed.available);
    setSaving(next);
    setError('');
    try {
      const saved = await api.updateGym(profile.id, { name: profile.name, missingEquipment: profile.missingEquipment,
        exerciseOverrides: override ? { ...rest, [exerciseId]: override } : rest, revision: profile.revision });
      // The gym it hands on shows at once; what depends on it is read again behind this switch.
      void apply!(saved).catch(() => undefined);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'This choice was not saved. Please retry.');
      // The gym changed elsewhere: take its current revision so the next choice can save.
      if (failure instanceof ApiError && failure.conflict) {
        try { await apply!(await api.gyms()); } catch { /* the message already says to retry */ }
      }
    } finally { setSaving(null); }
  }

  const descriptionId = `gym-availability-${exerciseId}`;
  return <>
    <SettingRow className="setting-row-inline" label={<strong>Available</strong>} description={description} descriptionId={descriptionId}>
      <Switch label={`Available at ${profile.name}`} describedBy={descriptionId} checked={available} disabled={saving !== null}
        onChange={next => void choose(next)} />
    </SettingRow>
    {error && <InlineError>{error}</InlineError>}
  </>;
}
