import { useRef, useState } from 'react';
import { NotebookPen, RotateCcw } from 'lucide-react';
import { validateText } from '../lib/validation';
import { Button } from './ui/Button';
import { TextAreaField } from './ui/Field';

export function WorkoutExerciseNote({ id, note, startNote, onSave }: {
  id: string;
  note: string;
  /** The note the exercise started this workout with; a changed note offers to go back to it. */
  startNote?: string | null;
  /** Shows the note at once and stores it behind that; false when it could not be stored. */
  onSave: (note: string) => Promise<boolean>;
}) {
  const [edit, setEdit] = useState<string | null>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const text = edit ?? note;
  const dirty = edit !== null && text !== note;
  const error = validateText(text, 'Exercise notes', 1000);
  const changedSinceStart = startNote != null && note.trim() !== startNote.trim();

  // The buttons leave with the edit, so focus steps back to the note rather than being lost. Not to its
  // field: that would bring a phone's keyboard straight back up.
  function clearEdit() {
    if (drawer.current?.contains(document.activeElement)) drawer.current.focus();
    setEdit(null);
  }

  /// The note is done with as soon as it is pressed. Words that could not be stored come back to be
  /// saved again, unless something newer is being typed by then.
  async function save() {
    if (!dirty || error) return;
    const saved = onSave(text.trim());
    clearEdit();
    if (!await saved) setEdit(typing => typing ?? text);
  }

  return <div className="workout-note-drawer" ref={drawer} tabIndex={-1}>
    <TextAreaField
      variant="note"
      label="Exercise notes"
      labelIcon={<NotebookPen size={14} />}
      autoGrow
      name={`note-${id}`}
      placeholder="Add form cues, machine setup, or seat height…"
      value={text}
      error={error}
      onChange={event => setEdit(event.target.value === note ? null : event.target.value)}
      headerAction={changedSinceStart && !dirty ? (
        <Button variant="tertiary" className="workout-note-reset"
          aria-label={startNote ? 'Reset note to the one this workout started with' : 'Clear note, as this workout started'}
          title="Reset to the note this workout started with" onClick={() => void onSave(startNote.trim())}>
          <RotateCcw size={14} aria-hidden="true" /> Reset
        </Button>
      ) : undefined}
      footer={dirty ? (
        <div className="workout-note-actions">
          <Button variant="tertiary" aria-label="Cancel note edit" onClick={clearEdit}>Cancel</Button>
          <Button variant="primary" disabled={Boolean(error)} onClick={() => void save()}>Save changes</Button>
        </div>
      ) : undefined}
    />
  </div>;
}
