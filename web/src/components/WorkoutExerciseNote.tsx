import { useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { validateText } from '../lib/validation';
import { Button } from './ui/Button';
import { TextAreaField } from './ui/Field';

export function WorkoutExerciseNote({ id, note, startNote, onSave }: {
  id: string;
  note: string;
  /** The note the exercise started this workout with; a changed note offers to go back to it. */
  startNote?: string | null;
  onSave: (note: string) => Promise<boolean>;
}) {
  const [edit, setEdit] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const drawer = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const text = edit ?? note;
  const dirty = edit !== null && text !== note;
  const error = validateText(text, 'Exercise notes', 1000);
  const changedSinceStart = startNote != null && note.trim() !== startNote.trim();

  function clearEdit() {
    setEdit(null);
    if (drawer.current?.contains(document.activeElement)) field.current?.focus();
  }

  async function save() {
    if (!dirty || error || saving) return;
    setSaving(true);
    try {
      if (await onSave(text.trim())) clearEdit();
    } finally { setSaving(false); }
  }

  async function resetToStart() {
    if (startNote == null || saving) return;
    setSaving(true);
    try {
      if (await onSave(startNote.trim())) setEdit(null);
    } finally { setSaving(false); }
  }

  return <div className="workout-note-drawer" ref={drawer}>
    {changedSinceStart && !dirty && (
      <Button variant="tertiary" className="workout-note-reset" disabled={saving}
        aria-label={startNote ? 'Reset note to the one this workout started with' : 'Clear note, as this workout started'}
        title="Reset to the note this workout started with" onClick={() => void resetToStart()}>
        <RotateCcw size={14} aria-hidden="true" /> Reset
      </Button>
    )}
    <TextAreaField ref={field} label="Exercise notes" autoGrow name={`note-${id}`}
      placeholder="Form cues, machine pin setup, seat height..." value={text} error={error}
      readOnly={saving} onChange={event => setEdit(event.target.value === note ? null : event.target.value)} />
    {(dirty || saving) && <div className="workout-note-actions">
      <Button disabled={saving} onClick={clearEdit}>Cancel note edit</Button>
      <Button variant="primary" disabled={Boolean(error)} aria-disabled={saving || undefined} onClick={() => void save()}>
        {saving ? 'Saving…' : 'Save changes'}
      </Button>
    </div>}
  </div>;
}
