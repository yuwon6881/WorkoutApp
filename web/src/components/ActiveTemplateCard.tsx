import type { HTMLAttributes } from 'react';
import { Library, Pencil, Play, RotateCcw, Trash2 } from 'lucide-react';
import type { Exercise, Template } from '../types';
import { isTemplateFinished, slotItemSummary } from '../lib/activeSlot';
import { plannedSetsLabel } from '../lib/plannedSets';
import { Button } from './ui/Button';
import { MenuItem } from './ui/MenuButton';
import { SlotCardHeader } from './SlotCardHeader';
import { SlotFinished, type SlotCardActions } from './ActiveProgramCard';
import './ActiveTemplateCard.css';

const LISTED_EXERCISES = 5;

/// A single workout in the active slot. It is one session with no week to work through, so it has no
/// ticks: it lists what is in it and offers Start, and once done it says so and offers a restart.
export function ActiveTemplateCard({ template, exercises, onStart, onEdit, hasActiveWorkout, activeTemplateId = null, actions, dragProps, moving }: {
  template: Template;
  exercises: Exercise[];
  onStart: () => void;
  onEdit: () => void;
  hasActiveWorkout: boolean;
  /** The plan the open workout came from; its own card continues that workout. */
  activeTemplateId?: string | null;
  actions: SlotCardActions;
  dragProps: HTMLAttributes<HTMLElement>;
  moving: boolean;
}) {
  const finished = isTemplateFinished(template);
  const inProgress = !finished && activeTemplateId === template.id;
  // Only one workout can be open at a time; another one's card says so rather than just greying out.
  const startBlocked = hasActiveWorkout && !inProgress && !finished;
  // One exercise over takes the line that counting it would have taken.
  const listed = template.exercises.length <= LISTED_EXERCISES + 1 ? template.exercises : template.exercises.slice(0, LISTED_EXERCISES);
  const hidden = template.exercises.length - listed.length;
  const more = hidden > 0 ? `+${hidden} more` : '';
  // The count shares Start's line, unless a reason or the finished state already has that place.
  const moreInList = more && (startBlocked || finished);

  return <section {...dragProps} className={`panel slot-card template-slot-card ${finished ? 'slot-card-finished' : ''} ${moving ? 'slot-card-moving' : ''}`}
    aria-busy={actions.busy}>
    <SlotCardHeader title={template.name} meta={slotItemSummary({ kind: 'template', template })}
      badge={finished ? <span className="tiny-label slot-finished-label">Finished</span>
        : inProgress ? <span className="tiny-label slot-progress-label">In progress</span> : undefined}
      menuLabel={`Actions for ${template.name}`}
      menu={<>
        <MenuItem disabled={actions.busy} onClick={actions.onMoveToLibrary}><Library size={14} />Move to library</MenuItem>
        <MenuItem disabled={actions.busy || !finished} onClick={actions.onRestart}><RotateCcw size={14} />Restart</MenuItem>
        <MenuItem disabled={actions.busy} onClick={onEdit}><Pencil size={14} />Edit workout</MenuItem>
        <MenuItem destructive disabled={actions.busy} onClick={actions.onDelete}><Trash2 size={14} />Delete workout</MenuItem>
      </>} />

    <ol className="template-slot-exercises">
      {listed.map((exercise, index) => <li key={exercise.id}>
        <span className="template-slot-place" aria-hidden="true">{index + 1}</span>
        <span className="template-slot-exercise">{exercise.name}</span>
        <small>{plannedSetsLabel(exercise, exercises.find(item => item.id === exercise.exerciseId))}</small>
      </li>)}
      {moreInList && <li className="template-slot-rest">{more}</li>}
    </ol>

    {finished ? <SlotFinished name={template.name} description="Restart or move to library." actions={actions} />
      : <div className="template-slot-foot">
        {startBlocked ? <span className="template-slot-note is-reason">Finish your open workout first.</span>
          : more && <span className="template-slot-note">{more}</span>}
        <Button variant="primary" className="slot-start-btn" disabled={startBlocked}
          aria-label={`${inProgress ? 'Continue' : 'Start'} ${template.name}`} onClick={onStart}>
          <Play size={14} fill="currentColor" />{inProgress ? 'Continue workout' : 'Start workout'}
        </Button>
      </div>}
  </section>;
}
