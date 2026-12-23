import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Exercise, ImportDraft, ImportView } from '../types';
import { ApiError, api } from '../lib/api';
import { applyAttentionFix } from '../lib/importAttentionFixes';
import { buildAttentionRows, type ImportIssueTarget } from '../lib/importAttentionRows';
import { ImportGoneError } from '../lib/importConflict';
import { scrollBehavior } from '../lib/motion';
import { resumableImport } from '../lib/importSelection';
import { importAcceptHint, importReviewActionLabel } from '../lib/importAcceptHint';
import { CardFeedback } from './ui/CardFeedback';
import { AlertTriangle } from 'lucide-react';
import { LiftLoader } from './ui/LiftLoader';
import { BackButton } from './ui/BackButton';
import { DraftOutline, type DraftOutlineHandle } from './ImportDraftTree';
import { useImportPipeline } from './useImportPipeline';
import { useImportDraftSaver } from './useImportDraftSaver';
import { ImportFailureBanner } from './ImportFailureBanner';
import { ImportAlternatives } from './ImportAlternatives';
import { useImportConflict } from './useImportConflict';
import { ImportConflictModal } from './ImportConflictModal';
import { ImportDiscardModal } from './ImportDiscardModal';
import { ImportRejectedFile } from './ImportRejectedFile';
import { ImportRestoreDraftModal } from './ImportRestoreDraftModal';
import { ImportReviewPanel } from './ImportReviewPanel';
import { ImportExternalPanel } from './ImportExternalPanel';
import { ImportSourceBar } from './ImportSourceBar';
import './Import.css';
import './ImportReviewSurface.css';

export function ImportReview({ exercises, imports, onBack, onChanged, notify }: {
  exercises: Exercise[]; imports: ImportView[]; onBack: () => void; onChanged: () => Promise<void>; notify?: (message: string) => void;
}) {
  const [selected, setSelected] = useState<ImportView | null>(() => resumableImport(imports));
  const [draft, setDraft] = useState<ImportDraft | null>(selected?.draft ?? null);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmRestoreDraft, setConfirmRestoreDraft] = useState(false);
  const [alternativeChoice, setAlternativeChoice] = useState<string | null>(null);
  const [acknowledgedUncertainty, setAcknowledgedUncertainty] = useState(false);
  const jsonFile = useRef<HTMLInputElement>(null);
  const reviewRef = useRef<HTMLElement>(null);
  const outlineRef = useRef<DraftOutlineHandle>(null);
  const arriving = useRef(false);

  const handleComplete = useCallback((count: number) => {
    notify?.(`Import complete! Read ${count} workout days. Review your program below.`);
    if (typeof document !== 'undefined' && document.hidden) {
      const originalTitle = document.title;
      document.title = 'Import complete — Workout';
      const onFocus = () => {
        document.title = originalTitle;
        window.removeEventListener('focus', onFocus);
      };
      window.addEventListener('focus', onFocus);
    }
    arriving.current = true;
  }, [notify]);

  // A finished import starts at the top of its review. It is put there before it is first drawn:
  // a scroll that runs afterwards moves a day out from under a finger already on it.
  useLayoutEffect(() => {
    if (!arriving.current || !reviewRef.current) return;
    arriving.current = false;
    reviewRef.current.scrollIntoView({ behavior: 'instant', block: 'start' });
  }, [draft]);

  const pipeline = useImportPipeline({ setSelected, setDraft, onChanged, onComplete: handleComplete });
  /// Imports thrown away on this screen, or found finished elsewhere. The list prop is refreshed
  /// after a discard, so until it lands it can still carry the row that was just removed.
  const discarded = useRef(new Set<string>());
  const leaveImport = useCallback((id: string) => {
    discarded.current.add(id);
    setExpandedDay(null); setSelected(null); setDraft(null);
    void onChanged();
  }, [onChanged]);
  const conflict = useImportConflict();
  const { fail } = pipeline;
  const selectedId = selected?.id;
  const handleGone = useCallback(() => {
    if (!selectedId) return;
    leaveImport(selectedId);
    fail(new ImportGoneError().message);
  }, [fail, leaveImport, selectedId]);
  const handleCombined = useCallback(() => notify?.('Combined with changes from another device.'), [notify]);
  const saver = useImportDraftSaver({ catalog: exercises, selected, setSelected, draft, setDraft, onChanged, setSaveError,
    askConflict: conflict.ask, onCombined: handleCombined, onGone: handleGone });
  const busy = pipeline.busy || saver.pending;

  // Discarding one import must not hide another that is still waiting for review: once the
  // screen is idle with nothing selected, it returns to the next ready draft, the same one
  // it would open on a fresh visit. When imports update in the background, keep
  // the selected row in sync with its latest status and draft.
  useEffect(() => {
    if (busy || saver.localDirty) return;
    if (!selected) {
      const next = resumableImport(imports, discarded.current);
      if (next) setSelected(next);
      return;
    }
    const matching = imports.find(item => item.id === selected.id);
    // A list refresh started before the latest save may finish afterward. It must not move the
    // editor's revision backward or the next save will conflict with this device's own write.
    if (matching && matching.revision >= selected.revision &&
      (matching.status !== selected.status || matching.stage !== selected.stage || matching.revision !== selected.revision)) {
      setSelected(matching);
      if (matching.draft) setDraft(matching.draft);
    }
  }, [busy, imports, selected, saver.localDirty]);

  useEffect(() => {
    let cancelled = false;
    if (!selected) { setDraft(null); return; }
    if (saver.localDirty) return;
    if (selected.draft) { setDraft(selected.draft); return; }
    if (selected.status === 'ready') {
      setLoadError('');
      api.getImport(selected.id).then(view => {
        if (!cancelled) { setSelected(view); setDraft(view.draft); }
      }).catch(failure => { if (!cancelled) setLoadError(failure instanceof ApiError ? failure.message : 'Could not load this import.'); });
    }
    return () => { cancelled = true; };
  }, [selected?.id, selected?.status, selected?.draft, loadAttempt]);

  useEffect(() => {
    setAlternativeChoice(selected?.stage === 'select' ? selected.selectedAlternativeId ?? null : null);
  }, [selected?.id, selected?.stage, selected?.selectedAlternativeId]);

  // Confirming holds until the details themselves change; an unrelated edit does not undo it.
  const uncertainIssues = (selected?.reviewIssues ?? []).filter(issue => issue.code === 'external_uncertainty');
  const uncertainCount = uncertainIssues.length;
  const uncertainKey = JSON.stringify(uncertainIssues.map(issue => [issue.exerciseLineId, issue.setIndex, issue.message]));
  useEffect(() => { setAcknowledgedUncertainty(false); }, [selected?.id, uncertainKey]);

  async function handleRestoreExercise(exerciseLineId: string) {
    await saver.mutate((view, revision) => api.restoreImportExercise(view.id, exerciseLineId, revision));
    notify?.('Exercise restored to default.');
  }

  const attentionRows = useMemo(() => selected ? buildAttentionRows(selected, draft) : [], [draft, selected]);
  const blockers = {
    saving: saver.localDirty, saveFailed: Boolean(saveError), attention: attentionRows.length,
    uncertain: uncertainCount, uncertainConfirmed: acknowledgedUncertainty
  };
  const acceptHint = importAcceptHint(blockers);
  const reviewLabel = importReviewActionLabel(blockers);

  function focusReviewIssue(target: ImportIssueTarget) {
    outlineRef.current?.focusIssue(target);
  }

  const retrySave = () => void saver.retry().catch(() => { /* the save error is already on screen */ });

  async function discardImport(id: string) {
    try {
      await api.discardImport(id);
    } catch (failure) {
      // Already finished or discarded elsewhere, which is what was asked for.
      if (!(failure instanceof ApiError && failure.status === 404)) throw failure;
    }
    setConfirmDiscard(false);
    leaveImport(id);
  }

  async function acceptProgram() {
    await saver.flush();
    await saver.act(view => api.acceptImport(view.id, view.revision, acknowledgedUncertainty));
    await onChanged();
    setSelected(null); setDraft(null);
    onBack();
  }

  // An open import replaces the entry panel with the slim source bar, so the screen shows one
  // thing at a time.
  const hasDraft = Boolean(selected);

  return <div className="import-page">
    <div className="page-heading">
      <div>
        <BackButton to="workouts" onClick={onBack} />
        <h1>Import a program</h1>
      </div>
    </div>

    <input name="program-json" ref={jsonFile} type="file" accept="application/json,.json" hidden aria-label="Program JSON file"
      onChange={e => {
        const chosen = e.target.files?.[0];
        e.target.value = '';
        if (chosen) { setSaveError(''); void pipeline.uploadExternal(chosen); }
      }} />

    {/* The entry panel is replaced by the slim source bar once a draft is open. */}
    {hasDraft
      ? <ImportSourceBar fileName={selected?.fileName} busy={busy} saving={saver.pending} saved={!saver.localDirty && !saveError}
        onChooseFile={() => jsonFile.current?.click()} />
      : <ImportExternalPanel busy={busy} failure={pipeline.externalFailure}
        progress={pipeline.progress}
        onChooseFile={() => jsonFile.current?.click()} onDismissFailure={pipeline.clearFailure}
        onDropFile={dropped => { setSaveError(''); void pipeline.uploadExternal(dropped); }}
        onSubmitText={text => { setSaveError(''); void pipeline.uploadExternal(text); }} />}

    {hasDraft && pipeline.progress && !pipeline.progress.settling && <p className="muted import-progress-line" role="status"><LiftLoader size="sm" />{pipeline.progress.label}…</p>}
    {hasDraft && pipeline.externalFailure && <ImportRejectedFile title="That file was not imported. The draft below is unchanged."
      failure={pipeline.externalFailure} onDismiss={pipeline.clearFailure} />}
    {pipeline.failure && <ImportFailureBanner failure={pipeline.failure} onDismiss={pipeline.clearFailure} />}
    {saveError && <CardFeedback message={saveError} action={{ label: 'Retry save', disabled: busy, onClick: retrySave }} />}
    {loadError && !draft && <CardFeedback message={loadError} action={{ label: 'Try again', onClick: () => setLoadAttempt(attempt => attempt + 1) }} />}

    {selected && selected.status === 'pending' && selected.stage === 'select' && selected.alternatives?.length
      ? <ImportAlternatives view={selected} choice={alternativeChoice} busy={busy} onChoose={setAlternativeChoice}
        onContinue={() => alternativeChoice && void pipeline.chooseAlternative(selected, alternativeChoice)} />
      : null}
    {selected && !draft && selected.status === 'ready' && !selected.error && !loadError && (
      <section className="panel" role="status">
        <div className="empty-message">
          <LiftLoader />
          <h3>Loading program draft…</h3>
          <p>Preparing the extracted days and exercises for review.</p>
        </div>
      </section>
    )}

    {selected && draft && selected.status === 'ready' && <>
      <ImportReviewPanel ref={reviewRef} view={selected} draft={draft} attentionRows={attentionRows}
        busy={busy}
        acknowledgedUncertainty={acknowledgedUncertainty} onAcknowledgeUncertainty={setAcknowledgedUncertainty}
        onNameChange={programName => saver.editLocal({ ...draft, programName })}
        onNameCommit={() => { if (saver.localDirty) void saver.persist(draft); }} onFocusIssue={focusReviewIssue}
        onFix={fix => void saver.persist(applyAttentionFix(draft, fix))}
        exercises={exercises} onApplyOption={next => { void saver.persistExercise(next)
          .catch(failure => pipeline.fail(failure instanceof Error ? failure.message : 'Could not use that answer. Try again.')); }} />
      {draft.workouts.length > 0 ? (
        <DraftOutline
          ref={outlineRef}
          draft={draft}
          expandedDay={expandedDay}
          setExpandedDay={setExpandedDay}
          exercises={exercises}
          onDayChange={saver.persistDay}
          onDraftChange={saver.persist}
          onExerciseChange={saver.persistExercise}
          onCustomExerciseCreated={onChanged}
          restorableExerciseLineIds={selected.restorableExerciseLineIds}
          onRestoreExercise={handleRestoreExercise}
          canRestoreDraft={selected.canRestoreDraft || saver.localDirty}
          acceptable={selected.acceptable && !saver.localDirty && !saveError && attentionRows.length === 0 &&
            (uncertainCount === 0 || acknowledgedUncertainty)}
          busy={busy}
          saveProblem={saveError ? { message: saveError, busy, onRetry: retrySave } : undefined}
          actionHint={acceptHint}
          blockedAction={reviewLabel ? { label: reviewLabel,
            onClick: () => reviewRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' }) } : undefined}
          onRestoreDraft={() => setConfirmRestoreDraft(true)}
          onDiscardDraft={() => setConfirmDiscard(true)}
          onAcceptProgram={() => pipeline.run('Creating the program…', acceptProgram)}
        />
      )
        : <section className="panel"><div className="empty-message"><AlertTriangle size={30} /><h3>No extracted days</h3><p>The draft needs at least one training or rest day.</p></div></section>}
      {confirmRestoreDraft && <ImportRestoreDraftModal
        onClose={() => setConfirmRestoreDraft(false)}
        onRestore={async () => {
          await saver.flush(false);
          saver.applyView(await saver.act(view => api.restoreImport(view.id, view.revision)));
          setConfirmRestoreDraft(false);
          notify?.('Draft restored to default extraction.');
        }} />}
      {confirmDiscard && <ImportDiscardModal name={draft.programName} onClose={() => setConfirmDiscard(false)}
        onDiscard={() => discardImport(selected.id)} />}
    </>}
    {conflict.question && <ImportConflictModal collisions={conflict.question.collisions}
      onChoose={conflict.question.answer} onClose={conflict.question.cancel} />}
  </div>;
}
