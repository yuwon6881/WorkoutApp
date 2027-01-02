import { useContext, useEffect, useRef, useState } from 'react';
import { GymAvailabilityContext } from '../lib/gymAvailability';
import { Pencil, Plus } from 'lucide-react';
import type { GymProfile, GymsView } from '../types';
import { api, ApiError } from '../lib/api';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { Field } from './ui/Field';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';
import { SettingRow } from './ui/SettingRow';
import { GymProfileEditor, type GymProfileInput } from './GymProfileEditor';
import { GymsLoading, useGymsView } from './useGymsView';
import './GymProfileSettings.css';

const NAME_LIMIT = 60;
// Mirrors GymProfileLimits.MaxProfiles; the server still decides.
const MAX_GYMS = 20;
const FRESH = '';

function summary(profile: GymProfile): string {
  const missing = profile.missingEquipment.length;
  const marked = Object.keys(profile.exerciseOverrides).length;
  const parts = [missing === 0 ? 'All equipment available' : `${missing} ${missing === 1 ? 'item' : 'items'} missing`];
  if (marked > 0) parts.push(`${marked} ${marked === 1 ? 'exercise' : 'exercises'} set by hand`);
  return parts.join(' · ');
}

/// Every gym the lifter trains at. The active one decides missing-equipment warnings, the weights
/// suggestions snap to, and the gym a new workout records. Their weights are a page of their own.
export function GymProfileSettings({ notify }: { notify: (message: string) => void }) {
  const { apply, switchLocked: hasActiveWorkout = false } = useContext(GymAvailabilityContext);
  const { view, setView, loadError, retry } = useGymsView();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  /** What a refused save had asked for, so the editor comes back with it. */
  const [refused, setRefused] = useState<GymProfileInput | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const [copyFrom, setCopyFrom] = useState(FRESH);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const footer = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (editing || adding || busy || !trigger.current) return;
    // A deleted gym takes its Edit button with it; focus lands on Add gym instead of the page.
    const target = trigger.current.isConnected ? trigger.current : footer.current?.querySelector('button');
    target?.focus();
    trigger.current = null;
  }, [editing, adding, busy]);

  /// With `shown`, the page reads as if the change were saved from the press on; a refusal puts the gyms back.
  async function run(action: () => Promise<GymsView>, done: string, shown?: (current: GymsView) => GymsView): Promise<boolean> {
    const before = view;
    if (shown && before) setView(shown(before));
    setBusy(true);
    setError('');
    try {
      const next = await action();
      setView(next);
      notify(done);
      // The rest of the app catches up behind; nothing on this page waits for it.
      void Promise.resolve(apply?.(next)).catch(() => undefined);
      return true;
    } catch (failure) {
      const message = failure instanceof ApiError ? failure.message : 'Your gyms were not saved. Please retry.';
      if (shown) setView(before);
      setError(message);
      if (!mounted.current) notify(message);
      // A gym changed elsewhere: read it again so the next save carries its current revision.
      if (failure instanceof ApiError && failure.conflict) {
        try { const fresh = await api.gyms(); setView(fresh); await apply?.(fresh); } catch { /* the message already says to retry */ }
      }
      return false;
    } finally { setBusy(false); }
  }

  async function create() {
    const trimmed = name.trim();
    if (!trimmed) { setNameError('Name the gym.'); return; }
    if (trimmed.length > NAME_LIMIT) { setNameError(`Use ${NAME_LIMIT} characters or fewer.`); return; }
    if (await run(() => api.createGym(trimmed, copyFrom || null), `${trimmed} added.`)) setAdding(false);
  }

  async function save(profile: GymProfile, input: GymProfileInput) {
    setEditing(null); setRefused(null);
    const saved = await run(() => api.updateGym(profile.id, { ...input, revision: profile.revision }), `${input.name} saved.`,
      current => ({ ...current, profiles: current.profiles.map(other => other.id === profile.id ? { ...other, ...input } : other) }));
    if (!saved) { setRefused(input); setEditing(profile.id); }
  }

  if (!view) return <GymsLoading error={loadError} onRetry={retry} />;

  const editingProfile = view.profiles.find(profile => profile.id === editing) ?? null;
  const atLimit = view.profiles.length >= MAX_GYMS;

  return <>
    {/* An open dialog shows its own failure; the page banner would sit behind it. */}
    {error && !adding && !editing && <CardFeedback message={error} />}
    <article className="panel settings-card load-settings-group gym-settings" aria-labelledby="gym-settings-title">
      <h3 id="gym-settings-title" className="sr-only">Your gyms</h3>
      {hasActiveWorkout && <p className="muted">Finish your workout to switch gyms.</p>}
      {view.profiles.map(profile => <SettingRow key={profile.id} className={profile.active ? 'setting-row-inline' : ''} descriptionId={`gym-${profile.id}-summary`} description={summary(profile)}
        label={<span className="gym-settings-name"><strong>{profile.name}</strong>{profile.active && <span className="tiny-label gym-active-label">In use</span>}</span>}>
        <div className="gym-settings-row-actions">
          {!profile.active && <Button variant="secondary" disabled={busy || hasActiveWorkout} aria-describedby={`gym-${profile.id}-summary`}
            onClick={() => void run(() => api.activateGym(profile.id), `Now training at ${profile.name}.`,
              current => ({ ...current, activeId: profile.id, profiles: current.profiles.map(other => ({ ...other, active: other.id === profile.id })) }))}>Use</Button>}
          <Button variant="secondary" disabled={busy} aria-label={`Edit ${profile.name}`} onClick={event => {
            trigger.current = event.currentTarget;
            setError(''); setRefused(null); setEditing(profile.id);
          }}><Pencil size={15} aria-hidden="true" /> Edit</Button>
        </div>
      </SettingRow>)}
      <div className="gym-settings-footer" ref={footer}>
        <p className="muted small-copy">{atLimit
          ? `You can keep up to ${MAX_GYMS} gyms. Delete one to add another.`
          : 'Plans and workouts flag exercises your gym can’t do.'}</p>
        <Button variant="secondary" disabled={busy || atLimit} onClick={event => {
          trigger.current = event.currentTarget;
          setName(''); setNameError(''); setCopyFrom(FRESH); setError(''); setAdding(true);
        }}><Plus size={15} aria-hidden="true" /> Add gym</Button>
      </div>
    </article>

    {adding && <Modal title="Add a gym" onClose={() => !busy && setAdding(false)}>
      <form className="dialog-form" noValidate onSubmit={event => { event.preventDefault(); void create(); }}>
        <div className="modal-body gym-create-form">
        {error && <CardFeedback message={error} />}
        <Field label="Name" name="gym-name" value={name} maxLength={NAME_LIMIT} autoComplete="off" error={nameError}
          onChange={event => { setName(event.target.value); setNameError(''); }} />
        <label className="field"><span>Start from</span><Select label="Start from" value={copyFrom} onChange={setCopyFrom}
          options={[{ value: FRESH, label: 'Everything available, default weights' },
            ...view.profiles.map(profile => ({ value: profile.id, label: `A copy of ${profile.name}` }))]} /></label>
        </div>
        <div className="modal-actions">
          <Button variant="secondary" disabled={busy} onClick={() => setAdding(false)}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={busy}>Add gym</Button>
        </div>
      </form>
    </Modal>}

    {editingProfile && <GymProfileEditor profile={editingProfile} initial={refused ?? editingProfile} equipment={view.equipment} busy={busy} error={error}
      onClose={() => !busy && setEditing(null)}
      onSave={input => save(editingProfile, input)}
      onDelete={async () => {
        setEditing(null);
        await run(() => api.deleteGym(editingProfile.id), `${editingProfile.name} deleted.`,
          current => ({ ...current, profiles: current.profiles.filter(other => other.id !== editingProfile.id) }));
      }} />}
  </>;
}
