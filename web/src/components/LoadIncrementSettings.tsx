import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import type { GymProfile, Unit } from '../types';
import { api, ApiError } from '../lib/api';
import { describeLoad, describeSource, equipmentLoadUnder, type EquipmentLoad, type LoadRule, type LoadSettingsOverview } from '../lib/exerciseLoads';
import { equipmentGroupInfo } from '../lib/equipmentGroups';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { LiftLoader } from './ui/LiftLoader';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';
import { SettingRow } from './ui/SettingRow';
import { SettingRowsSkeleton } from './ui/SkeletonText';
import { LoadRuleEditor } from './LoadRuleEditor';
import './LoadIncrementSettings.css';

type WeightSettingsProps = {
  unit: Unit;
  notify: (message: string) => void;
  onChanged?: () => void | Promise<void>;
};

export function LoadIncrementSettings({ profiles, activeId, onChanged, ...props }: WeightSettingsProps & {
  profiles: GymProfile[];
  activeId: string;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const gym = profiles.find(profile => profile.id === selectedId) ?? profiles.find(profile => profile.id === activeId);
  if (!gym) return null;

  return <article className="panel settings-card load-settings-group" aria-labelledby="load-equipment-title">
    <h3 id="load-equipment-title">Equipment defaults</h3>
    <p className="muted">{profiles.length === 1 ? `For ${gym.name}. ` : ''}Override per exercise in Exercises.</p>
    {profiles.length > 1 && <SettingRow label={<strong>Gym</strong>} description="Gym to edit.">
      <Select ariaLabel="Gym for weight increments" value={gym.id}
        options={profiles.map(profile => ({ value: profile.id, label: profile.active ? `${profile.name} (in use)` : profile.name }))}
        onChange={setSelectedId} />
    </SettingRow>}
    <EquipmentLoadRows {...props} gym={gym} onChanged={gym.id === activeId ? onChanged : undefined} />
  </article>;
}

type LoadedWeights = { gymId: string; unit: Unit; overview: LoadSettingsOverview };

function EquipmentLoadRows({ gym, unit, notify, onChanged }: WeightSettingsProps & { gym: GymProfile }) {
  // Steps are resolved for one unit, so they are kept and drawn with the unit they were read in
  // until the next unit's read arrives; a pound label never shows a kilogram step.
  const [loaded, setLoaded] = useState<LoadedWeights | null>(null);
  const [editing, setEditing] = useState<EquipmentLoad | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ gymId: string; message: string } | null>(null);
  const [reload, setReload] = useState(0);
  const [loadingGymId, setLoadingGymId] = useState<string | null>(null);
  const editingTrigger = useRef<HTMLButtonElement | null>(null);
  const error = failure?.gymId === gym.id ? failure.message : '';
  const switching = Boolean(loaded && (loaded.gymId !== gym.id || loaded.unit !== unit) && !error);

  useEffect(() => { setEditing(null); }, [gym.id, unit]);

  useEffect(() => {
    if (editing || busy || !editingTrigger.current) return;
    // Touch dialogs may lose the native return target when their sheet is unmounted.
    editingTrigger.current.focus();
    editingTrigger.current = null;
  }, [editing, busy]);

  useEffect(() => {
    const controller = new AbortController();
    setFailure(null);
    api.loadSettings(gym.id, unit, controller.signal).then(overview => {
      if (!controller.signal.aborted) setLoaded({ gymId: gym.id, unit, overview });
    }).catch(reason => {
      if (!controller.signal.aborted) setFailure({ gymId: gym.id, message: reason instanceof Error ? reason.message : 'Could not load weight settings.' });
    });
    return () => controller.abort();
  }, [gym.id, reload, unit]);

  useEffect(() => {
    if (!switching) return;
    const timer = setTimeout(() => setLoadingGymId(gym.id), 200);
    return () => {
      clearTimeout(timer);
      setLoadingGymId(null);
    };
  }, [gym.id, switching]);

  /// The row shows the new rule and the dialog is gone before the server answers; a refusal puts the
  /// earlier rule back and says why.
  async function save(before: LoadedWeights, item: EquipmentLoad, rule: LoadRule) {
    const label = equipmentGroupInfo(item.group).label;
    setBusy(true);
    setFailure(null);
    setEditing(null);
    setLoaded({ ...before, overview: { ...before.overview,
      equipment: before.overview.equipment.map(other => other.group === item.group ? equipmentLoadUnder(item, rule) : other) } });
    try {
      const overview = await api.saveEquipmentLoad(before.gymId, item.group, { ...rule, revision: item.revision, unit: before.unit });
      setLoaded(current => current && (current.gymId !== before.gymId || current.unit !== before.unit) ? current : { ...before, overview });
      notify(`${label} weights saved for ${gym.name}.`);
      void Promise.resolve(onChanged?.()).catch(() => undefined);
    } catch (reason) {
      setLoaded(current => current && (current.gymId !== before.gymId || current.unit !== before.unit) ? current : before);
      setFailure({ gymId: before.gymId, message: `${label} keeps its earlier weights. ${reason instanceof ApiError ? reason.message : 'The new ones could not be saved. Try again.'}` });
    } finally { setBusy(false); }
  }

  if (error && (!loaded || loaded.gymId !== gym.id)) return <CardFeedback title="Could not load weight settings" message={error}
    action={{label: 'Retry', onClick: () => setReload(value => value + 1)}} />;
  if (!loaded) return <SettingRowsSkeleton rows={4} label="Loading weight settings" />;

  const { overview, unit: shown } = loaded;

  // Types with no exercises and no rule of their own would only be noise.
  const groups = overview.equipment.filter(item => item.exerciseCount > 0 || item.source === 'equipment');

  return <>
    {error && <CardFeedback message={error}
      action={{label: 'Reload settings', onClick: () => { setLoaded(null); setReload(value => value + 1); }}} />}

    <div className="load-settings-rows">
      <div inert={switching} className={loadingGymId === gym.id && switching ? 'load-settings-pending' : undefined}>
        {groups.map(item => {
          const info = equipmentGroupInfo(item.group);
          return <SettingRow key={item.group} className="setting-row-inline" label={<strong>{info.label}</strong>} descriptionId={`load-${item.group}-description`}
            description={`${describeLoad(item.stepKg, item.availableLoadsKg, shown)} · ${describeSource(item.source, item.group)}`}>
            <Button variant="secondary" disabled={busy || Boolean(error)} aria-label={`Edit ${info.label} weights`} aria-describedby={`load-${item.group}-description`}
              onClick={event => {
                editingTrigger.current = event.currentTarget;
                setEditing(item);
              }}>
              <Pencil size={15} aria-hidden="true" /> Edit
            </Button>
          </SettingRow>;
        })}
      </div>
      {switching && loadingGymId === gym.id && <div className="load-settings-status" role="status">
        <LiftLoader size="sm" /> <span>Loading weights for {gym.name}…</span>
      </div>}
    </div>

    {editing && <Modal title={`${equipmentGroupInfo(editing.group).label} weights`} onClose={() => setEditing(null)}>
      <div className="modal-body">
        <LoadRuleEditor key={`${gym.id}-${shown}-${editing.group}-${editing.revision}`} unit={shown} name={`equipment-${editing.group}`}
          rule={{ loadStepKg: editing.ownStepKg, availableLoadsKg: editing.ownAvailableLoadsKg }}
          perSide={equipmentGroupInfo(editing.group).perSide} inheritedStepKg={editing.appDefaultStepKg}
          note={`${gym.name} · ${describeSource(editing.source, editing.group)}`}
          onSubmit={rule => void save(loaded, editing, rule)} onCancel={() => setEditing(null)} />
      </div>
    </Modal>}
  </>;
}
