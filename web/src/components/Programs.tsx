import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange, Dumbbell, FileText, Play, Plus } from 'lucide-react';
import type { AppResource, Bootstrap, Exercise, Program, Session, Template } from '../types';
import { acknowledgeProgram } from '../lib/programAcknowledgement';
import { viewReadCache } from '../lib/viewReadCache';
import { useViewReadScope } from '../lib/viewReadScope';
import { ApiError, api } from '../lib/api';
import { createEmptyProgramDraft } from '../lib/programDraftWeeks';
import { slotItemId, slotLayout, slotMoveSettled, type SlotItem } from '../lib/activeSlot';
import { editWorkoutDraft, holdsDraft, newWorkoutDraft, workoutDraftInput, type WorkoutDraft } from '../lib/workoutEditorDraft';
import { Button } from './ui/Button';
import { CountTag } from './ui/CountTag';
import { CardFeedback } from './ui/CardFeedback';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { usePageStep, useStepScroll } from './ui/pageMotion';
import { LibraryGroup, SlotKind } from './SlotKind';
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

export function Programs({ data, exercises, onStart, onStartEmpty, onPreview, onAddFromPdf, onChanged, onData, onSession, ensureResources, onTemplateSaved, onTemplateStored, onTemplateDeleted, notify }: {
  data: Bootstrap; exercises: Exercise[]; onStart: (templateId: string) => void;
  /** Starts a workout with no plan; exercises are added in the workout sheet. */
  onStartEmpty?: () => void; onPreview: (templateId: string) => void; onChanged: () => Promise<void>;
  /** Opens the steps for having an AI agent create a program from a file. */
  onAddFromPdf: () => void;
  /** Opens a finished workout's review, for program days already completed. */
  onSession?: (session: Session) => void;
  /** Changes what the app holds, for what the server answered to a change made here. */
  onData?: (update: (current: Bootstrap) => Bootstrap) => void;
  ensureResources?: (resources: AppResource[], throwOnError?: boolean, force?: boolean) => Promise<void>;
  onTemplateSaved?: (template: Template) => void;
  /** The server's copy of a workout, learnt of without a Save. */
  onTemplateStored?: (template: Template) => void;
  onTemplateDeleted?: (id: string) => void;
  notify?: (message: string) => void;
}) {
  const [draft, setDraft] = useState<WorkoutDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const createAttempt = useRef<{ payload: string; id: string } | null>(null);
  const [building, setBuilding] = useState(false);
  const [editingProgramId, setEditingProgramId] = useState<string | null>(null);
  // Building or editing a program takes this page's place, one step in from it.
  const page = useRef<HTMLDivElement>(null);
  const place = building || editingProgramId ? 1 : 0;
  usePageStep(page, place);
  useStepScroll(place);

  const scope = useViewReadScope();
  /** Shown from the server's answer to the change itself; the lists are read again behind it. */
  const acknowledge = (saved: Program) => {
    if (scope) viewReadCache.set(`${scope}:program:${saved.id}`, saved.revision, saved);
    onData?.(current => acknowledgeProgram(current, saved));
  };
  const handleChanged = async () => {
    await onChanged();
    if (ensureResources) {
      await ensureResources(['programs', 'templates'], true, true);
    }
  };
  // An exercise made while editing joins the library at once; nothing else on this page changed.
  const refreshLibrary = async () => { await (ensureResources ? ensureResources(['catalog'], true, true) : onChanged()); };
  const savedHolder = useMemo(() => slotLayout(data.programs, data.templates, null).holder, [data.programs, data.templates]);
  const slot = useWorkoutSlotActions({ holder: savedHolder, onChanged: handleChanged, onTemplateDeleted });
  const { drag, handlers } = useWorkoutSlotDrag(slot.drop);
  const { holder, libraryPrograms, libraryTemplates } = useMemo(
    () => slotLayout(data.programs, data.templates, slot.optimistic),
    [data.programs, data.templates, slot.optimistic]
  );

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
        const { id } = savedDraft;
        saved = await api.updateTemplate(id, { ...input, idempotencyId: crypto.randomUUID() }).catch(async failure => {
          if (!(failure instanceof ApiError && failure.conflict)) throw failure;
          const stored = await api.getTemplate(id).catch(() => null);
          if (!stored || !holdsDraft(stored, savedDraft)) throw failure;
          return stored;
        });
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
    if (slot.optimistic && slotMoveSettled(data.programs, data.templates, slot.optimistic)) slot.clearOptimistic();
  }, [slot, data.programs, data.templates]);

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
    return <div ref={page}><ProgramBuilderPage initialDraft={createEmptyProgramDraft()} exercises={exercises}
      onBack={() => setBuilding(false)}
      onCreated={async name => { notify?.(`${name} is in your library.`); await handleChanged().catch(() => undefined); }} onCustomExerciseCreated={refreshLibrary} /></div>;
  }

  if (editingProgramId) {
    return <div ref={page}><ProgramEditPage programId={editingProgramId} exercises={exercises} activeTemplateId={activeTemplateId}
      onBack={() => setEditingProgramId(null)} onSaved={saved => { notify?.(`${saved.name} saved.`); acknowledge(saved); void handleChanged().catch(() => undefined); }} onCustomExerciseCreated={refreshLibrary} /></div>;
  }

  return <>
    <div className="pp-workouts-page" ref={page}>
      <div className="page-heading">
        <h1 data-page-heading tabIndex={-1}>Workouts</h1>
        <div className="heading-actions">
          {onStartEmpty && !hasActiveWorkout && <Button onClick={onStartEmpty}><Play size={15} fill="currentColor" />Empty workout</Button>}
          <MenuButton label="Add a workout or program" text="New" variant="primary" icon={<Plus size={17} />}>
            <MenuItem onClick={() => open()}><Dumbbell size={14} />New workout</MenuItem>
            <MenuItem onClick={() => setBuilding(true)}><CalendarRange size={14} />New program</MenuItem>
            <MenuItem onClick={onAddFromPdf}><FileText size={14} />Add from a PDF</MenuItem>
          </MenuButton>
        </div>
      </div>
      {slot.error && <CardFeedback message={slot.error} />}

      <section className="program-section">
        <div className="section-heading has-count"><h2>Active plan</h2>{holder && <SlotKind kind={holder.kind} />}</div>
        <ActiveSlotDropZone carried={drag?.from === 'library' && !drag.returning ? drag.item : null}
          over={drag?.overZone === 'active' && drag.from === 'library'} occupied={Boolean(holder)}
          hasLibrary={libraryCount > 0} onNewWorkout={() => open()} onAddFromPdf={onAddFromPdf}
          sole={soleItem ? { item: soleItem, busy: slot.busy, onActivate: () => slot.activate(soleItem) } : null}>
          {holder?.kind === 'program' && <ActiveProgramCard key={holder.program.id} program={holder.program} exercises={exercises} unit={data.preferences.unit} onStart={onStart} onPreview={onPreview} onChanged={handleChanged} onSaved={acknowledge} onSession={onSession}
            onEdit={() => setEditingProgramId(holder.program.id)}
            hasActiveWorkout={hasActiveWorkout} activeTemplateId={activeTemplateId} actions={cardActions(holder)} dragProps={dragProps(holder, 'active')}
            moving={movingId === holder.program.id} dragging={draggingId === slotItemId(holder)} />}
          {holder?.kind === 'template' && <ActiveTemplateCard key={holder.template.id} template={holder.template} exercises={exercises} onStart={() => onPreview(holder.template.id)}
            onEdit={() => open(holder.template)} hasActiveWorkout={hasActiveWorkout} activeTemplateId={activeTemplateId} actions={cardActions(holder)}
            dragProps={dragProps(holder, 'active')} moving={movingId === holder.template.id} />}
        </ActiveSlotDropZone>
      </section>

      <section className={`program-section slot-library-zone ${drag?.overZone === 'library' && drag.from === 'active' ? 'slot-zone-over' : ''}`}
        data-slot-zone="library">
        <div className="section-heading has-count"><h2>Workout library</h2>
          {libraryCount > 0 && <CountTag>{libraryCount}<span className="sr-only"> saved</span></CountTag>}</div>
        {drag?.from === 'active' && <p className="slot-library-hint" role="status">Drop here to move it back to your library</p>}
        <LibraryGroup title="Programs" count={libraryPrograms.length}><div className="slot-library-list">
          {libraryPrograms.map(program => {
            const item: SlotItem = { kind: 'program', program };
            return <LibraryProgramCard key={program.id} program={program} exercises={exercises} busy={slot.busy}
              onActivate={() => slot.activate(item)} onEdit={() => setEditingProgramId(program.id)} onDelete={() => slot.remove(item)} dragProps={dragProps(item, 'library')} dragging={draggingId === slotItemId(item)} />;
          })}
        </div></LibraryGroup>
        <LibraryGroup title="Workouts" count={libraryTemplates.length}><div className="routine-library-list">{libraryTemplates.map(template => {
          const item: SlotItem = { kind: 'template', template };
          return <RoutineCard key={template.id} template={template} exercises={exercises} busy={slot.busy}
            hasActiveWorkout={hasActiveWorkout} activeTemplateId={activeTemplateId} onStart={() => onPreview(template.id)}
            onActivate={() => slot.activate(item)} onEdit={() => open(template)} onDelete={() => slot.remove(item)} dragProps={dragProps(item, 'library')} />;
        })}</div></LibraryGroup>
        {libraryCount === 0 && (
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
      onStored={onTemplateStored} onCustomExerciseCreated={refreshLibrary} />}
  </>;
}
