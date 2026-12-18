import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Dumbbell, FileText, FolderOpen, Play, Plus, Trash2, Zap } from 'lucide-react';
import type { AppResource, Bootstrap, Exercise, Session, Template } from '../types';
import { api } from '../lib/api';
import { createEmptyProgramDraft } from '../lib/importDraftWeeks';
import { slotItemId, slotItemName, type SlotItem } from '../lib/activeSlot';
import { resumableImport } from '../lib/importSelection';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { WorkoutEditorModal, type WorkoutDraft } from './WorkoutEditorModal';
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

export function Programs({ data, exercises, onStart, onStartEmpty, onPreview, onImport, onChanged, onSession, ensureResources, onTemplateSaved, onTemplateDeleted }: {
  data: Bootstrap; exercises: Exercise[]; onStart: (templateId: string) => void;
  /** Starts a workout with no plan; exercises are added in the workout sheet. */
  onStartEmpty?: () => void; onPreview: (templateId: string) => void; onImport: () => void; onChanged: () => Promise<void>;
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
    setDraft(template
      ? { id: template.id, name: template.name, focus: template.focus, revision: template.revision, exercises: structuredClone(template.exercises), canRestore: template.canRestore, isLegacyBaseline: template.isLegacyBaseline }
      : { id: null, name: '', focus: '', revision: null, exercises: [] });
  };

  async function save(savedDraft: WorkoutDraft) {
    setBusy(true);
    const input = {
      name: savedDraft.name.trim(), focus: savedDraft.focus.trim(), note: null, revision: savedDraft.revision,
      exercises: savedDraft.exercises.map(e => ({ exerciseId: e.exerciseId, sourceName: e.sourceName || e.name, note: e.note || null, sets: e.sets,
        sequenceGroup: e.sequenceGroup || null, substitutions: e.substitutions ?? [], sourcePage: e.sourcePage ?? null,
        slotKey: e.slotKey ?? null, restSeconds: e.restSeconds ?? null, demoUrl: e.demoUrl ?? null,
        demoLinks: e.demoLinks ?? null }))
    };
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
  const activeImport = resumableImport(data.imports);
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
      onCreated={async () => { await onChanged(); }} />;
  }

  if (editingProgramId) {
    return <ProgramEditPage programId={editingProgramId} exercises={exercises} activeTemplateId={activeTemplateId}
      onBack={() => setEditingProgramId(null)} onSaved={handleChanged} />;
  }

  return <>
    <div className="pp-workouts-page">
      <div className="page-heading">
        <h1 data-page-heading tabIndex={-1}>Workouts</h1>
        <div className="heading-actions">
          {onStartEmpty && !hasActiveWorkout && <Button onClick={onStartEmpty}><Play size={16} />Empty workout</Button>}
          <MenuButton label="Add a workout or program" text="New" variant="primary" icon={<Plus size={17} />}>
            <MenuItem onClick={() => open()}><Dumbbell size={14} />New workout</MenuItem>
            <MenuItem onClick={() => setBuilding(true)}><Plus size={14} />New program</MenuItem>
            <MenuItem onClick={onImport}><FileText size={14} />Import a program</MenuItem>
          </MenuButton>
        </div>
      </div>
      {/* While a workout is open, Import answers with a toast saying why (App.tsx openImport) rather than a standing note. */}

      {activeImport && !hasActiveWorkout && (
        <section className="panel ready-import-card pp-import-banner" role="status">
          <div className="pp-import-banner-content">
            <div className="pp-import-icon-tile" aria-hidden="true">
              <FileText size={22} />
            </div>
            <div className="ready-import-info pp-import-banner-info">
              <div className="pp-import-chip-row">
                <span className="ready-import-badge pp-import-status-chip">
                  {activeImport.status === 'ready' ? 'Import ready' : 'Choose a version'}
                </span>
              </div>
              <h3 className="pp-import-filename" title={activeImport.fileName || 'Imported program'}>
                {activeImport.fileName || 'Imported program'}
              </h3>
              <p className="pp-import-desc">
                {activeImport.status === 'ready'
                  ? 'Review the schedule and exercises, then create the program.'
                  : 'The file holds more than one version. Choose the one to import.'}
              </p>
            </div>
          </div>
          <Button variant="primary" onClick={onImport} className="pp-import-banner-action">
            Review program <ArrowRight size={16} />
          </Button>
        </section>
      )}

      {slot.error && <CardFeedback message={slot.error} />}

      <section className="program-section">
        <div className="section-heading"><h2>Active plan</h2></div>
        <ActiveSlotDropZone over={drag?.overZone === 'active' && drag.from === 'library'} occupied={Boolean(displayHolder)}
          hasLibrary={libraryCount > 0} onNewWorkout={() => open()} onImport={onImport}
          sole={soleItem ? { name: slotItemName(soleItem), busy: slot.busy, onActivate: () => slot.activate(soleItem) } : null}>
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
        <div className="section-heading"><h2>Workout library</h2>
          <span className="muted">{libraryCount} saved</span></div>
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
          return <RoutineCard key={template.id} template={template} exercises={exercises} onEdit={() => open(template)}
            hasActiveWorkout={hasActiveWorkout} activeTemplateId={activeTemplateId}
            onStart={() => onPreview(template.id)} dragProps={dragProps(item, 'library')}
            menu={<MenuButton label={`Actions for ${template.name}`} triggerClassName="slot-card-menu-trigger" portal>
              <MenuItem disabled={slot.busy} onClick={() => slot.activate(item)}><Zap size={14} />Make active</MenuItem>
              <MenuItem destructive disabled={slot.busy} onClick={() => slot.remove(item)}><Trash2 size={14} />Delete workout</MenuItem>
            </MenuButton>} />;
        })}</div>
          : libraryPrograms.length === 0 && (
            <section className="panel pp-library-empty-card" aria-label="Workout library empty">
              <div className="pp-library-empty-content">
                <div className="pp-library-empty-icon" data-tone="amber" aria-hidden="true">
                  <FolderOpen size={22} />
                </div>
                <div className="pp-library-empty-text">
                  <h3>{holder ? 'No other workouts' : 'Library empty'}</h3>
                  <p>
                    {!holder ? 'Workouts and programs you build or import are kept here until you activate them.'
                      : exercises.length
                      ? 'Create a workout or program, or import one. Saved routines and multi-week programs wait here until you activate them.'
                      : 'Import a program to start. Your saved programs and routines will wait here until you activate them.'}
                  </p>
                </div>
              </div>
              {/* With nothing at all saved, the first-run card above already offers these two starts. */}
              {holder && <div className="pp-library-empty-actions">
                {exercises.length > 0 && <Button variant="secondary" onClick={() => open()}><Dumbbell size={15} />New workout</Button>}
                <Button variant="secondary" onClick={onImport}><FileText size={15} />Import a program</Button>
              </div>}
            </section>
          )}
      </section>
    </div>

    {drag && <SlotDragGhost drag={drag} />}
    {slot.confirmation && <SlotConfirmDialog confirmation={slot.confirmation} onCancel={slot.cancel} onConfirm={slot.confirm} />}
    {draft && <WorkoutEditorModal initialDraft={draft} exercises={exercises} busy={busy} onSave={save} onDelete={remove} onClose={() => setDraft(null)} />}
  </>;
}
