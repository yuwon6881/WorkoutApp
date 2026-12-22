import type { HTMLAttributes } from 'react';
import { Pencil, Play, Trash2, Zap } from 'lucide-react';
import type { Exercise, Template } from '../types';
import { lineThumbMuscle } from '../lib/muscleThumbTarget';
import { showTimedTarget } from '../lib/setDuration';
import { showReps, showSetCount } from '../lib/training';
import { Button } from './ui/Button';
import { MenuItem } from './ui/MenuButton';
import { MuscleThumb } from './MuscleThumb';
import { SlotCardHeader } from './SlotCardHeader';
import './RoutineCard.css';

const LISTED_EXERCISES = 3;

/// A saved workout in the library, built like the saved programs above it: the same heading with
/// everything rarer behind its menu, then what is in it, and one action to start it.
export function RoutineCard({ template, exercises, busy, onStart, onActivate, onEdit, onDelete, hasActiveWorkout = false, activeTemplateId = null, dragProps }: {
  template: Template; exercises: Exercise[]; busy: boolean;
  onStart: () => void; onActivate: () => void; onEdit: () => void; onDelete: () => void;
  hasActiveWorkout?: boolean; activeTemplateId?: string | null;
  dragProps?: HTMLAttributes<HTMLElement>;
}) {
  const setCount = template.exercises.reduce((total, exercise) => total + exercise.sets.filter(set => !set.warmup).length, 0);
  const exerciseCount = template.exercises.length;
  const hidden = exerciseCount - LISTED_EXERCISES;
  const inProgress = hasActiveWorkout && activeTemplateId === template.id;

  return <section {...dragProps} className="panel slot-card routine-card">
    <SlotCardHeader title={template.name}
      meta={`${exerciseCount} ${exerciseCount === 1 ? 'exercise' : 'exercises'} · ${showSetCount(setCount)}`}
      menuLabel={`Actions for ${template.name}`}
      menu={<>
        <MenuItem disabled={busy} onClick={onActivate}><Zap size={14} />Make active</MenuItem>
        <MenuItem disabled={busy} onClick={onEdit}><Pencil size={14} />Edit workout</MenuItem>
        <MenuItem destructive disabled={busy} onClick={onDelete}><Trash2 size={14} />Delete workout</MenuItem>
      </>} />
    <ol className="routine-card-exercises">
      {template.exercises.slice(0, LISTED_EXERCISES).map(e => {
        const working = e.sets.filter(set => !set.warmup);
        const library = exercises.find(exercise => exercise.id === e.exerciseId);
        const target = !working[0] ? '—' : library?.trackingMode === 'duration' ? showTimedTarget(working[0]) : showReps(working[0]);
        return <li key={e.id}>
          <MuscleThumb muscle={lineThumbMuscle(e.name, library) ?? ''} shade={1} aspect={1} className="routine-card-thumb" />
          <span className="routine-card-exercise">{e.name}</span>
          <small>{working.length} × {target}</small>
        </li>;
      })}
    </ol>
    <div className="routine-card-foot">
      {hidden > 0 && <span className="routine-card-more">+{hidden} more</span>}
      <Button className="routine-card-start" disabled={hasActiveWorkout && !inProgress} onClick={onStart}>
        <Play size={14} fill="currentColor" />{inProgress ? 'Continue workout' : 'Start workout'}
      </Button>
    </div>
  </section>;
}
