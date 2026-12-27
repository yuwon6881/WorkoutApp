import { useEffect, useMemo, useRef, useState } from 'react';
import { Dumbbell, FileText, Play, Plus } from 'lucide-react';
import type { AppResource, Bootstrap, Exercise, Session, Template } from '../types';
import { api } from '../lib/api';
import { createEmptyProgramDraft } from '../lib/programDraftWeeks';
import { slotItemId, type SlotItem } from '../lib/activeSlot';
import { editWorkoutDraft, newWorkoutDraft, workoutDraftInput, type WorkoutDraft } from '../lib/workoutEditorDraft';
import { Button } from './ui/Button';
import { CountTag } from './ui/CountTag';
import { CardFeedback } from './ui/CardFeedback';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { WorkoutEditorModal } from './WorkoutEditorModal';
import { ProgramBuilderPage } from './ProgramBuilderPage';
import { ProgramEditPage } from './ProgramEditPage';
import { RoutineCard } from './RoutineCard';
import { ActiveProgramCard, type SlotCardActions } from './ActiveProgramCard';
import { ActiveTemplateCard } from './ActiveTemplateCard';
import { LibraryProgramCard } from './LibraryProgramCard';
import { ActiveSlotDropZone, SlotConfirmDialog, SlotDragGhost } from './WorkoutSlotZones';
import { useWorkoutSlotDrag } from './useWorkoutSlotDrag';
import { useWorkoutSlotActions } from './useWorkoutSlotActions';
import './WorkoutSlot.css';
import './Programs.css';
import './ProgramsPolish.css';

export function Programs({ data, exercises, onStart, onStartEmpty, onPreview, onAddFromPdf, onChanged, onSession, ensureResources, onTemplateSaved, onTemplateDeleted }: {
  data: Bootstrap; exercises: Exercise[]; onStart: (templateId: string) => void;
  /** Starts a workout with no plan; exercises are added in the workout sheet. */
  onStartEmpty?: () => void; onPreview: (templateId: string) => void; onChanged: () => Promise<void>;
  /** Opens the steps for having an AI agent create a program from a file. */
  onAddFromPdf: () => void;
  /** Opens a finished workout's review, for program days already completed. */
  onSession?: (session: Session) => void;
  ensureResources?: (resources: AppResource[], throwOnError?: boolean, force?: boolean) => Promise<void>;
  onTemplateSaved?: (template: Template) => void;
  onTemplateDeleted?: (id: string) => void;
}) {
  const [draft, setDraft] = useState<WorkoutDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const createAttempt = useRef<{ payload: string; id: string } | null>(null);
  const [building, setBuilding] = useState(false);
  const [editingProgramId, setEditingProgramId] = useState<string | null>(null);

  const rawActiveProgram = data.programs.find(program => program.active) ?? null;
  const rawActiveTemplate = data.templates.find(template => template.active) ?? null;
  const holder = useMemo<SlotItem | null>(() => rawActiveProgram ? { kind: 'program', program: rawActiveProgram }
    : rawActiveTemplate ? { kind: 'template', template: rawActiveTemplate } : null, [rawActiveProgram, rawActiveTemplate]);
  const handleChanged = async () => {
    await onChanged();
    if (ensureResources) {
      await ensureResources(['programs', 'templates'], true, true);
    }
  };
  // An exercise made while editing joins the library at once; nothing else on this page changed.
  const refreshLibrary = async () => { await (ensureResources ? ensureResources(['catalog'], true, true) : onChanged()); };
  const slot = useWorkoutSlotActions({ holder, onChanged: handleChanged, onTemplateDeleted });
  const { drag, handlers } = useWorkoutSlotDrag(slot.drop);

  const activeProgram = useMemo(() => {
    if (slot.optimistic?.type === 'set-active') {
      return slot.optimistic.item.kind === 'program' ? slot.optimistic.item.program : null;
    }
    if (slot.optimistic?.type === 'set-library' && holder?.kind === 'program') {
      return null;
    }
    return rawActiveProgram;
  }, [slot.optimistic, rawActiveProgram, holder]);

  const activeTemplate = useMemo(() => {
    if (slot.optimistic?.type === 'set-active') {
      return slot.optimistic.item.kind === 'template' ? slot.optimistic.item.template : null;
    }
    if (slot.optimistic?.type === 'set-library' && holder?.kind === 'template') {
      return null;
    }
    return rawActiveTemplate;
  }, [slot.optimistic, rawActiveTemplate, holder]);

  const displayHolder = useMemo<SlotItem | null>(() => activeProgram ? { kind: 'program', program: activeProgram }
    : activeTemplate ? { kind: 'template', template: activeTemplate } : null, [activeProgram, activeTemplate]);

  const open = (template?: Template) => {
    createAttempt.current = null;
    setDraft(template ? editWorkoutDraft(template) : newWorkoutDraft());
  };

  async function save(savedDraft: WorkoutDraft) {
    setBusy(true);
    const input = workoutDraftInput(savedDraft);
    try {
      let saved: Template;
      if (savedDraft.id) {
        saved = await api.updateTemplate(savedDraft.id, { ...input, idempotencyId: crypto.randomUUID() });
      } else {
        // An unchanged retry may be recovering a successful write whose response was lost.
        const payload = JSON.stringify(input);
        if (createAttempt.current?.payload !== payload) createAttempt.current = { payload, id: crypto.randomUUID() };
        saved = await api.createTemplate({ ...input, idempotencyId: createAttempt.current.id });
        createAttempt.current = null;
      }
      onTemplateSaved?.(saved);
      setDraft(null);
      if (!onTemplateSaved) void onChanged();
    } finally { setBusy(false); }
  }

  async function remove(id: string) {
    setBusy(true);
    try { await api.deleteTemplate(id); onTemplateDeleted?.(id); setDraft(null); if (!onTemplateDeleted) void onChanged(); }
    finally { setBusy(false); }
  }

  const hasActiveWorkout = Boolean(data.activeWorkout?.active);
  // The plan the open workout was started from, so its card continues it instead of refusing a start.
  const activeTemplateId = data.activeWorkout?.active ? data.activeWorkout.templateId : null;

  useEffect(() => {
    if (!slot.optimistic) return;
    if (slot.optimistic.type === 'set-active') {
      if (slot.optimistic.item.kind === 'program' && rawActiveProgram?.id === slot.optimistic.item.program.id) {
        slot.clearOptimistic();
      } else if (slot.optimistic.item.kind === 'template' && rawActiveTemplate?.id === slot.optimistic.item.template.id) {
        slot.clearOptimistic();
      }
    } else if (slot.optimistic.type === 'set-library') {
      if (slot.optimistic.item.kind === 'program' && rawActiveProgram?.id !== slot.optimistic.item.program.id) {
        slot.clearOptimistic();
      } else if (slot.optimistic.item.kind === 'template' && rawActiveTemplate?.id !== slot.optimistic.item.template.id) {
        slot.clearOptimistic();
      }
    }
  }, [slot.optimistic, rawActiveProgram, rawActiveTemplate, slot]);

  const libraryPrograms = useMemo(() => {
    let list = data.programs.filter(program => !program.active);
    if (slot.optimistic?.type === 'set-active' && slot.optimistic.item.kind === 'program') {
      const activeId = slot.optimistic.item.program.id;
      list = list.filter(p => p.id !== activeId);
      if (holder?.kind === 'program' && holder.program.id !== activeId) {
        list = [holder.program, ...list];
      }
    } else if (slot.optimistic?.type === 'set-library' && slot.optimistic.item.kind === 'program') {
      const returning = slot.optimistic.item.program;
      if (!list.some(p => p.id === returning.id)) {
        list = [returning, ...list];
      }
    }
    return list;
  }, [data.programs, slot.optimistic, holder]);

  const libraryTemplates = useMemo(() => {
    let list = data.templates.filter(template => !template.active);
    if (slot.optimistic?.type === 'set-active' && slot.optimistic.item.kind === 'template') {
      const activeId = slot.optimistic.item.template.id;
      list = list.filter(t => t.id !== activeId);
      if (holder?.kind === 'template' && holder.template.id !== activeId) {
        list = [holder.template, ...list];
      }
    } else if (slot.optimistic?.type === 'set-library' && slot.optimistic.item.kind === 'template') {
      const returning = slot.optimistic.item.template;
      if (!list.some(t => t.id === returning.id)) {
        list = [returning, ...list];
      }
    }
    return list;
  }, [data.templates, slot.optimistic, holder]);

  const libraryCount = libraryPrograms.length + libraryTemplates.length;
  // A lone saved workout or program can be made active with one tap instead of a drag.
  const soleItem: SlotItem | null = libraryCount !== 1 ? null
    : libraryPrograms[0] ? { kind: 'program', program: libraryPrograms[0] } : { kind: 'template', template: libraryTemplates[0] };
  const movingId = slot.confirmation?.movingId ?? null;
  const draggingId = drag ? slotItemId(drag.item) : null;
  const cardActions = (item: SlotItem): SlotCardActions => ({
    busy: slot.busy,
    onMoveToLibrary: () => slot.moveToLibrary(item),
    onRestart: () => slot.restart(item),
    onDelete: () => slot.remove(item)
  });
  const dragProps = (item: SlotItem, from: 'active' | 'library') => ({
    ...handlers(item, from),
    'data-slot-dragging': draggingId === slotItemId(item) ? 'true' : undefined
  });

  if (building) {
    return <ProgramBuilderPage initialDraft={createEmptyProgramDraft()} exercises={exercises}
      onBack={() => setBuilding(false)}
      onCreated={async () => { await onChanged(); }} onCustomExerciseCreated={refreshLibrary} />;
  }

  if (editingProgramId) {
    return <ProgramEditPage programId={editingProgramId} exercises={exercises} activeTemplateId={activeTemplateId}
      onBack={() => setEditingProgramId(null)} onSaved={handleChanged} onCustomExerciseCreated={refreshLibrary} />;
  }

  return <>
    <div className="pp-workouts-page">
      <div className="page-heading">
        <h1 data-page-heading tabIndex={-1}>Workouts</h1>
        <div className="heading-actions">
          {onStartEmpty && !hasActiveWorkout && <Button onClick={onStartEmpty}><Play size={15} fill="currentColor" />Empty workout</Button>}
          <MenuButton label="Add a workout or program" text="New" variant="primary" icon={<Plus size={17} />}>
            <MenuItem onClick={() => open()}><Dumbbell size={14} />New workout</MenuItem>
            <MenuItem onClick={() => setBuilding(true)}><Plus size={14} />New program</MenuItem>
            <MenuItem onClick={onAddFromPdf}><FileText size={14} />Add from a PDF</MenuItem>
          </MenuButton>
        </div>
      </div>
      {slot.error && <CardFeedback message={slot.error} />}

      <section className="program-section">
        <div className="section-heading"><h2>Active plan</h2></div>
        <ActiveSlotDropZone carried={drag?.from === 'library' && !drag.returning ? drag.item : null}
          over={drag?.overZone === 'active' && drag.from === 'library'} occupied={Boolean(displayHolder)}
          hasLibrary={libraryCount > 0} onNewWorkout={() => open()} onAddFromPdf={onAddFromPdf}
          sole={soleItem ? { item: soleItem, busy: slot.busy, onActivate: () => slot.activate(soleItem) } : null}>
          {displayHolder?.kind === 'program' && <ActiveProgramCard key={displayHolder.program.id} program={displayHolder.program} exercises={exercises} unit={data.preferences.unit} onStart={onStart} onPreview={onPreview} onChanged={handleChanged} onSession={onSession}
            onEdit={() => setEditingProgramId(displayHolder.program.id)}
            hasActiveWorkout={hasActiveWorkout} activeTemplateId={activeTemplateId} actions={cardActions(displayHolder)} dragProps={dragProps(displayHolder, 'active')}
            moving={movingId === displayHolder.program.id} dragging={draggingId === slotItemId(displayHolder)} />}
          {displayHolder?.kind === 'template' && <ActiveTemplateCard key={displayHolder.template.id} template={displayHolder.template} onStart={() => onPreview(displayHolder.template.id)}
            onEdit={() => open(displayHolder.template)} hasActiveWorkout={hasActiveWorkout} activeTemplateId={activeTemplateId} actions={cardActions(displayHolder)}
            dragProps={dragProps(displayHolder, 'active')} moving={movingId === displayHolder.template.id} />}
        </ActiveSlotDropZone>
      </section>

      <section className={`program-section slot-library-zone ${drag?.overZone === 'library' && drag.from === 'active' ? 'slot-zone-over' : ''}`}
        data-slot-zone="library">
        <div className="section-heading has-count"><h2>Workout library</h2>
          {libraryCount > 0 && <CountTag>{libraryCount}<span className="sr-only"> saved</span></CountTag>}</div>
        {drag?.from === 'active' && <p className="slot-library-hint" role="status">Drop here to move it back to your library</p>}
        {libraryPrograms.length > 0 && <div className="slot-library-list">
          {libraryPrograms.map(program => {
            const item: SlotItem = { kind: 'program', program };
            return <LibraryProgramCard key={program.id} program={program} exercises={exercises} busy={slot.busy}
              onActivate={() => slot.activate(item)} onEdit={() => setEditingProgramId(program.id)} onDelete={() => slot.remove(item)} dragProps={dragProps(item, 'library')} dragging={draggingId === slotItemId(item)} />;
          })}
        </div>}
        {libraryTemplates.length ? <div className="routine-library-list">{libraryTemplates.map(template => {
          const item: SlotItem = { kind: 'template', template };
          return <RoutineCard key={template.id} template={template} exercises={exercises} busy={slot.busy}
            hasActiveWorkout={hasActiveWorkout} activeTemplateId={activeTemplateId} onStart={() => onPreview(template.id)}
            onActivate={() => slot.activate(item)} onEdit={() => open(template)} onDelete={() => slot.remove(item)} dragProps={dragProps(item, 'library')} />;
        })}</div>
          : libraryPrograms.length === 0 && (
            <section className="panel pp-library-empty-card" aria-label="Workout library empty">
              <div className="pp-library-empty-content">
                <div className="pp-library-empty-text">
                  <h3>{holder ? 'No other workouts' : 'Library empty'}</h3>
                  <p>
                    {!holder ? 'What you build or add from a PDF waits here until you activate it.'
                      : exercises.length
                      ? 'Build a workout, or add a program from a PDF. It waits here until you activate it.'
                      : 'Add a program from a PDF to start. It waits here until you activate it.'}
                  </p>
                </div>
              </div>
              {/* With nothing at all saved, the first-run card above already offers these two starts. */}
              {holder && <div className="pp-library-empty-actions">
                {exercises.length > 0 && <Button variant="secondary" onClick={() => open()}><Dumbbell size={15} />New workout</Button>}
                <Button variant="secondary" onClick={onAddFromPdf}><FileText size={15} />Add from a PDF</Button>
              </div>}
            </section>
          )}
      </section>
    </div>

    {drag && <SlotDragGhost drag={drag} />}
    {slot.confirmation && <SlotConfirmDialog confirmation={slot.confirmation} onCancel={slot.cancel} onConfirm={slot.confirm} />}
    {draft && <WorkoutEditorModal initialDraft={draft} exercises={exercises} busy={busy} onSave={save} onDelete={remove} onClose={() => setDraft(null)}
      onCustomExerciseCreated={refreshLibrary} />}
  </>;
}
