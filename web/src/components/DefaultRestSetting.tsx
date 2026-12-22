import type { Preferences } from '../types';
import { SettingRow } from './ui/SettingRow';
import { Select } from './ui/Select';

export const DEFAULT_REST_SECONDS = 90;
const CHOICES = [30, 45, 60, 90, 120, 150, 180, 240, 300];

export function restChoiceLabel(seconds: number): string {
  if (seconds < 60) return `${seconds} sec`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} min ${rest} sec` : `${minutes} min`;
}

/// The account's rest timer for exercises that set none of their own: empty workouts and exercises
/// added mid-workout. A program's or an exercise's own rest always wins over it.
export function DefaultRestSetting({ preferences, onPreferences }: {
  preferences: Preferences;
  onPreferences: (next: Preferences) => void | Promise<void>;
}) {
  const current = preferences.restSeconds ?? DEFAULT_REST_SECONDS;
  // A value saved by an older build (or the API) that is not one of the choices still shows as itself.
  const choices = CHOICES.includes(current) ? CHOICES : [...CHOICES, current].sort((a, b) => a - b);
  return (
    <SettingRow
      label={<strong>Default rest</strong>}
      description="Fallback when no rest is set."
      descriptionId="default-rest-description"
      info={{
        content: 'Used when the exercise and its plan set no rest, such as in an empty workout. Program rests still apply.',
        label: 'Default rest info'
      }}
    >
      <Select
        name="default-rest"
        ariaLabel="Default rest"
        value={current}
        options={choices.map(seconds => ({ value: seconds, label: restChoiceLabel(seconds) }))}
        onChange={seconds => void onPreferences({ ...preferences, restSeconds: seconds })}
      />
    </SettingRow>
  );
}
