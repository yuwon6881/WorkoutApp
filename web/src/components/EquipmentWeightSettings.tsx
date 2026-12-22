import type { Unit } from '../types';
import { LoadIncrementSettings } from './LoadIncrementSettings';
import { GymsLoading, useGymsView } from './useGymsView';

/// The weight steps of each kind of equipment, gym by gym.
export function EquipmentWeightSettings({ unit, notify, onChanged }: {
  unit: Unit;
  notify: (message: string) => void;
  onChanged?: () => void | Promise<void>;
}) {
  const { view, loadError, retry } = useGymsView();
  return view
    ? <LoadIncrementSettings profiles={view.profiles} activeId={view.activeId} unit={unit} notify={notify} onChanged={onChanged} />
    : <GymsLoading error={loadError} onRetry={retry} />;
}
