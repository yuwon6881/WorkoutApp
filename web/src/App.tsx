// First-screen styles stay eager. Optional feature CSS loads before the shell stylesheet through
// featureCss, so navigating later cannot invert the existing cascade.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { RefreshCw, Settings, Sparkles, WifiOff } from 'lucide-react';
import type { AppResource, Exercise, Session } from './types';
import { finishSyncState } from './lib/backgroundSyncRetry';
import { ApiError, api } from './lib/api';
import { useApp } from './app/useApp';
import { useTabNavigation } from './app/useTabNavigation';
import { useSaveIndicator } from './app/useSaveIndicator';
import { useKeyboardInset } from './app/useKeyboardInset';
import { useWorkoutLinkRequest } from './app/useWorkoutLinkRequest';
import { usePreparedWorkout } from './app/usePreparedWorkout';
import { useStartupWait } from './app/useStartupWait';
import { clearPreparedWorkout } from './lib/preparedWorkout';
import { nextWorkout, planName } from './lib/nextWorkout';
import { emptyWorkoutName } from './lib/emptyWorkoutName';
import { acknowledgeTemplate } from './lib/templateAcknowledgement';
import { useAppUpdate } from './app/useAppUpdate';
import { usePullToRefresh } from './app/usePullToRefresh';
import { useWindowTier } from './lib/breakpoints';
import { installNativeShell, isStandalone } from './lib/platform';
import { hasUnresolvedRecovery } from './lib/workoutRecoveryComparison';
import { Button } from './components/ui/Button';
import { CardFeedback } from './components/ui/CardFeedback';
import { SaveStatus } from './components/SaveStatus';
import { MotionScene } from './components/ui/Motion';
import './components/BottomNav.css';
import { BottomNav, type DockAction } from './components/BottomNav';
import { SideNav } from './components/SideNav';
import { NAV } from './app/navigation';
import { AppLoading } from './components/AppLoading';
import { AppFirstFrame } from './components/AppFirstFrame';
import { ShellToast } from './components/ShellToast';
import { loggedWorkingShare } from './lib/workoutShare';
import { AuthLoading } from './components/AuthLoading';
import { ViewSkeleton } from './components/ViewSkeleton';
import { Auth, BackgroundWorkoutSync, Dashboard, ExerciseDetailModal, ExerciseLibrary, ImportReview, MuscleBalanceView, Programs, SessionDetail, SettingsView, Workout, WorkoutSheet, WorkoutPreviewModal, ResumeWorkoutButton, ShellRestTimer, prefetchView, retryFailedTabs } from './app/lazyViews';
import { AppContexts } from './app/AppContexts';
import { useAppTheme } from './app/useAppTheme';
import { useWorkoutCompletion } from './app/useWorkoutCompletion';
import { useLiveWorkoutSync } from './app/useLiveWorkoutSync';
const AiAssistantPanel = lazy(() => import('./components/AiAssistantPanel').then(module => ({ default: module.AiAssistantPanel })));
const InstallAppCard = lazy(() => import('./components/InstallAppCard').then(module => ({ default: module.InstallAppCard })));
const ConnectionRecovery = lazy(() => import('./components/ui/ConnectionRecovery').then(module => ({ default: module.ConnectionRecovery })));
const OfflineRecoveryShell = lazy(() => import('./components/OfflineRecoveryShell').then(module => ({ default: module.OfflineRecoveryShell })));
const StartupWorkoutDialog = lazy(() => import('./components/StartupWorkoutDialog'));
import type { AiUiAction } from './lib/api/ai';
import type { RestState } from './lib/restTimer';
import type { AiInvocationRequest } from './components/useAiConversation';

/// Matches the server's refusal in ImportService.Create, so both sides say the same thing.
const IMPORT_BLOCKED_MESSAGE = 'Finish or discard the active workout before importing a program.';

export default function App() {
  const app = useApp();
  const { data, status, loading, signedOut, online } = app;
  const { tab, setTab, settingsSection, setSettingsSection } = useTabNavigation();
  useKeyboardInset();
  useEffect(() => prefetchView('overview'), []);
  // The workout sheet is small and must be ready the moment Start is tapped, so it warms once the
  // signed-in shell is idle rather than on the tap; it stays out of the first load.
  useEffect(() => {
    if (!data?.account.id) return;
    const idle = window.requestIdleCallback ?? ((callback: () => void) => window.setTimeout(callback, 1500));
    idle(() => { prefetchView('workoutSheet'); prefetchView('workoutPreview'); });
  }, [data?.account.id]);
  useEffect(() => installNativeShell(), []);
  const appUpdate = useAppUpdate();
  // Offline has its own banner, so the top bar only reports saves while connected.
  const saveIndicator = useSaveIndicator(status);
  const showSaveStatus = online && saveIndicator !== 'hidden';
  const [training, setTraining] = useState(false);
  const neededResources: AppResource[] = tab === 'program' ? ['catalog', 'programs', 'templates']
    : tab === 'exercises' || tab === 'import' ? ['catalog'] : [];
  const resourcesReady = neededResources.every(resource => (data?.resources?.[resource] || data?.loadedResources?.[resource]));
  const viewLabel = NAV.find(item => item.id === tab)?.label ?? (tab === 'import' ? 'Import' : 'Settings');
  useEffect(() => {
    if (data && !app.unconfirmed && neededResources.some(resource => !data.resources?.[resource])) void app.ensureResources(neededResources);
  }, [tab, data?.account.id, data?.resources, resourcesReady, training, app.unconfirmed]);

  // A browser tab already has its own pull-to-refresh; the installed and Android apps do not.
  const pullToRefresh = usePullToRefresh(app.reload, useWindowTier() === 'compact' && isStandalone() && !training && online);
  const [reviewRecovery, setReviewRecovery] = useState(false);
  const [exerciseDetail, setExerciseDetail] = useState<Exercise | null>(null);
  const [toast, setToast] = useState('');
  const openedRecovery = useRef<string | null>(null);
  const markOpenedRecovery = useCallback((id: string) => { openedRecovery.current = id; }, []);
  const completion = useWorkoutCompletion({ app, training, setTraining, setReviewRecovery, setToast, markOpenedRecovery });
  const { detail, setDetail, finishedId } = completion;
  useLiveWorkoutSync(app, completion.onWorkoutFinish);
  const handleFinishReview = useCallback((saved: Session) => completion.onFinishInterrupted(saved.id, 'The program changed before finishing. Open the workout to review.'), [completion.onFinishInterrupted]);
  const handleFinishConflict = useCallback((record: { sessionId: string }) => completion.onFinishInterrupted(record.sessionId, 'This workout changed on another device. Review both versions before saving.', { reviewRecovery: true }), [completion.onFinishInterrupted]);
  const [starting, setStarting] = useState(false);
  const [startingName, setStartingName] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ id: string; name: string } | null>(null);
  useEffect(() => {
    if ((preview || training) && online && !app.unconfirmed && !data?.resources?.catalog) void app.ensureResources(['catalog']);
  }, [preview?.id, training, data?.account.id, data?.resources?.catalog, online, app.unconfirmed]);
  useEffect(() => { setPreview(null); }, [data?.account.id, data?.activeWorkout?.id]);
  const startCancelled = useRef(false);
  // Set when the workout sheet replaces the stand-in shown while starting, so it does not rise twice.
  const [sheetContinues, setSheetContinues] = useState(false);
  useEffect(() => { if (!training) setSheetContinues(false); }, [training]);
  const [actionError, setActionError] = useState('');
  useEffect(() => { setActionError(''); }, [tab]);
  const [isAiOpen, setIsAiOpen] = useState(false);
  const [aiInvocation, setAiInvocation] = useState<AiInvocationRequest | null>(null);
  const recovery = app.recovery;
  const finishPending = Boolean(recovery?.operations.some(operation => operation.type === 'finish'));
  const detailSync = detail && finishPending && recovery?.sessionId === detail.id
    ? finishSyncState(Boolean(data) && online && !app.unconfirmed, status) : null;
  const reviewFinishSync = useCallback(() => { completion.closeDetail(); setTraining(true); }, [completion.closeDetail]);
  const { session: prepared, outdated } = usePreparedWorkout(data, online && !app.unconfirmed && !loading && !starting && !data?.activeWorkout && !recovery);
  const { waiting: waitingForNext, setWaiting: setWaitingForNext, mustWait, openSavedCopy } = useStartupWait({
    data, unconfirmed: app.unconfirmed, loading, online, preparedTemplateId: prepared?.templateId,
    onConfirmed: () => runDockAction(),
    onSavedCopy: today => { setActionError(''); setPreview({ id: today.id, name: today.name }); }
  });
  const recoverySession = recovery && (!data || data.account.id === recovery.accountId) ? recovery.draft : null;
  const hasServerWorkout = Boolean(data?.activeWorkout?.active);
  const workoutSession = recoverySession && (reviewRecovery || !hasServerWorkout || data?.activeWorkout?.id === recoverySession.id)
    ? recoverySession : data?.activeWorkout ?? null;
  useEffect(() => { if (training && workoutSession) setStartingName(null); }, [training, workoutSession]);
  const importBlocked = Boolean(workoutSession?.active);
  useEffect(() => {
    if (importBlocked || training) {
      prefetchView('resumeWorkout');
      prefetchView('sessionDetail');
      prefetchView('backgroundWorkoutSync');
    }
  }, [importBlocked, training]);

  useAppTheme(data?.preferences.theme, signedOut);
  // A session summary credits muscles from the exercise library, which Overview does not load.
  const [detailCatalogSettled, setDetailCatalogSettled] = useState(false);
  useEffect(() => {
    if (!detail || data?.resources?.catalog) return;
    let current = true;
    setDetailCatalogSettled(false);
    void app.ensureResources(['catalog']).finally(() => { if (current) setDetailCatalogSettled(true); });
    return () => { current = false; };
  }, [detail?.id, data?.account.id]);
  const detailCatalogLoading = Boolean(detail) && !data?.resources?.catalog && !detailCatalogSettled;
  // Unknown until the shell timer loads, so the minimized bar waits rather than showing no rest. The
  // timer comes first in every screen below, so switching screens never remounts it.
  const [restState, setRestState] = useState<RestState | null>(null);
  const restTimerDriver = <Suspense key="rest-timer" fallback={null}>
    <ShellRestTimer data={data} recovery={recovery} recoverySession={recoverySession} devicePreferences={app.devicePreferences}
      setToast={setToast} onState={setRestState} />
  </Suspense>;
  useEffect(() => {
    if (recovery && openedRecovery.current !== recovery.sessionId && (!data || data.account.id === recovery.accountId) &&
      (!data?.activeWorkout?.active || data.activeWorkout.id === recovery.sessionId) &&
      (recovery.draft.active || hasUnresolvedRecovery(recovery))) {
      openedRecovery.current = recovery.sessionId;
      setTraining(true);
    }
  }, [recovery?.sessionId, recovery?.conflict, data?.activeWorkout?.id, data?.account.id]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 4500); return () => clearTimeout(timer); }, [toast]);
  /// A workout can become active while the import screen is already open — restored from recovery
  /// on this device, or started on another one. The screen closes rather than staying open around
  /// an upload the server would now refuse, and says why instead of just moving.
  useEffect(() => {
    if (tab === 'import' && importBlocked) { setTab('program'); setToast(IMPORT_BLOCKED_MESSAGE); }
  }, [tab, importBlocked]);
  useWorkoutLinkRequest({
    data, recovery, loading,
    openWorkout: () => setTraining(true), reviewRecovery: () => setReviewRecovery(true), notify: setToast
  });

  // The home-screen shortcut opens /?start=today: resume what is open, or start today's workout.
  useEffect(() => {
    if (!data || loading || new URLSearchParams(window.location.search).get('start') !== 'today') return;
    const url = new URL(window.location.href);
    url.searchParams.delete('start');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    if (data.activeWorkout?.active) { setTraining(true); return; }
    const today = nextWorkout(data);
    if (today) void start(today.id);
    else setToast('No workout is queued yet. Choose one from Workouts.');
  }, [data?.account.id, loading]);

  const connectingWorkout = waitingForNext && <Suspense fallback={null}><StartupWorkoutDialog loading={loading} onRetry={app.reload} onClose={() => setWaitingForNext(false)} onUseSavedCopy={openSavedCopy} /></Suspense>;

  if (signedOut) return <>{restTimerDriver}<Suspense fallback={<AuthLoading />}><Auth /></Suspense></>;

  if (loading && !data && !recovery) return <>{restTimerDriver}<AppFirstFrame onWorkout={() => setWaitingForNext(true)} />{connectingWorkout}</>;

  if ((!data || app.unconfirmed) && recovery) return <>{restTimerDriver}<Suspense fallback={<AppLoading />}><OfflineRecoveryShell
    recovery={recovery}
    loading={loading}
    training={Boolean(training && workoutSession)}
    finishPending={finishPending}
    onOpenWorkout={() => setTraining(true)}
    onReconnect={app.reload}
    workoutContent={training && workoutSession ? (
      <Suspense fallback={<div className="panel recovery-card recovery-loading-card" role="status">Opening your saved workout…</div>}>
        <Workout session={workoutSession} accountId={recovery.accountId} preferences={recovery.preferences}
          exercises={[]} queue={app.queue} online={false} recovery={recovery} recoveryStore={app.recoveryStore} onRecoveryChange={app.setRecovery} isAccountCurrent={app.isAccountCurrent}
          advance={{ nextExercise: app.devicePreferences.autoAdvance, supersetPartner: app.devicePreferences.supersetAdvance }}
          notificationSetLogging={app.devicePreferences.notificationSetLogging} onSaved={() => undefined} onClose={() => setTraining(false)}
          onFinish={completion.onWorkoutFinish} onFinishReview={handleFinishReview} onConflict={handleFinishConflict}
          onDiscard={async () => { app.setRecovery(null); setTraining(false); await app.reload(); }} />
      </Suspense>
    ) : null}
  >
    <Suspense fallback={null}>{detail && <SessionDetail session={detail} preferences={data?.preferences ?? recovery.preferences} exercises={data?.exercises ?? []} catalogLoading={detailCatalogLoading} justFinished={detail.id === finishedId} sync={detailSync} onReviewSync={reviewFinishSync} onClose={completion.closeDetail} />}</Suspense>
    {toast && <ShellToast message={toast} />}
  </OfflineRecoveryShell></Suspense></>;

  if (!data) return <>{restTimerDriver}<Suspense fallback={<AppLoading />}><ConnectionRecovery message={app.error} onRetry={app.reload}/></Suspense>{connectingWorkout}</>;

  /// Starting a plan creates the session at once: its content is already on the card that offered
  /// it. Anything unresolved on this device still comes first.
  async function start(templateId: string | null, useSavedPlan = false) {
    setActionError('');
    if (recovery && recovery.accountId === data!.account.id && hasUnresolvedRecovery(recovery)) {
      setActionError('Resolve the saved workout before starting another one. Its local changes are still available for review.');
      setReviewRecovery(true);
      setTraining(true);
      return;
    }
    if (data!.activeWorkout?.active) { setTraining(true); return; }
    await beginWorkout(templateId, useSavedPlan);
  }

  /** A finished standalone workout that is still saved can be run again; program days follow their run instead. */
  function repeatableTemplateId(session: Session): string | null {
    if (session.active || !session.templateId || session.programId || workoutSession?.active) return null;
    const template = data?.templates?.find(item => item.id === session.templateId);
    return template && !template.programId ? template.id : null;
  }

  function previewWorkout(templateId: string) {
    const hasOpenSession = Boolean(data!.activeWorkout?.active)
      || Boolean(recovery && recovery.accountId === data!.account.id && hasUnresolvedRecovery(recovery));
    if (hasOpenSession || starting) { void start(templateId); return; }
    if (mustWait(templateId) && loading && online) { setWaitingForNext(true); return; }
    setActionError('');
    setPreview({ id: templateId, name: planName(data!, templateId) });
  }

  const dockAction: DockAction = workoutSession?.active ? 'resume' : nextWorkout(data) ? 'start' : 'choose';
  /// A dock action previews the next plan; an open workout continues immediately.
  function runDockAction() {
    if (!data) { setWaitingForNext(true); return; }
    const today = nextWorkout(data!);
    if (dockAction === 'resume') setTraining(true);
    else if (dockAction === 'start' && today) previewWorkout(today.id);
    else if (app.unconfirmed) setWaitingForNext(true);
    else setTab('program');
  }

  /// A null template starts an empty workout, built in the sheet with Add an exercise.
  async function beginWorkout(templateId: string | null, useSavedPlan: boolean) {
    if (starting || !data) return;
    setStarting(true); setActionError('');
    startCancelled.current = false;
    const name = templateId === null ? emptyWorkoutName(new Date()) : planName(data, templateId);
    setStartingName(name);
    prefetchView('workout');
    try {
      const saved = useSavedPlan || app.unconfirmed || !navigator.onLine ? prepared : null;
      const { startWorkoutSession } = await import('./app/startWorkoutSession');
      const result = await startWorkoutSession(data, templateId, saved, !app.unconfirmed, app.isAccountCurrent, name);
      if (!result) { setStartingName(null); return; }
      app.setRecovery(result.recovery);
      if (result.existing) {
        setReviewRecovery(true);
        setTraining(true);
        return;
      }
      clearPreparedWorkout();
      openedRecovery.current = result.session.id;
      app.setActiveWorkout(result.session);
      if (!startCancelled.current) { setSheetContinues(true); setTraining(true); }
    } catch (failure) {
      setActionError(failure instanceof Error ? failure.message : 'Could not start that workout.');
      setStartingName(null);
    }
    finally { setStarting(false); }
  }

  /// Reading a program rewrites the account's programs and the days a session starts from, so it
  /// may not begin while a workout is open. The server refuses it outright; this keeps the app from
  /// offering a screen whose first action would be rejected. Guarding here as well as on the menu
  /// item covers a tab restored from an earlier visit.
  function openImport() {
    if (importBlocked) { setToast(IMPORT_BLOCKED_MESSAGE); return; }
    setTab('import');
  }

  async function openExercise(id: string) {
    const key = id.trim().toLowerCase();
    const existing = data!.exercises.find(candidate => candidate.id === id || candidate.name.toLowerCase() === key || candidate.slug.toLowerCase() === key || candidate.aliases.some(alias => alias.toLowerCase() === key));
    if (existing) { setExerciseDetail(existing); return; }
    try {
      if (!data!.resources?.catalog) {
        const catalogExercise = (await api.exercises()).find(candidate => candidate.id === id || candidate.name.toLowerCase() === key || candidate.slug.toLowerCase() === key || candidate.aliases.some(alias => alias.toLowerCase() === key));
        if (catalogExercise) { setExerciseDetail(catalogExercise); return; }
      }
      const insight = await api.exerciseInsight(id);
      const archived: Exercise = {
        id: insight.id, slug: `exercise-${insight.id}`, name: insight.name, muscle: insight.muscle,
        equipment: insight.equipment, aliases: [], loadStepKg: insight.loadStepKg,
        loadModel: insight.loadModel, category: insight.category, weightBasis: insight.weightBasis,
        trackingMode: insight.trackingMode, secondaryMuscles: insight.secondaryMuscles,
        source: insight.isCustom ? 'custom' : 'catalog',
        isCustom: insight.isCustom, archived: insight.archived
      };
      setExerciseDetail(archived);
    } catch (failure) {
      setActionError(failure instanceof ApiError ? failure.message : 'That exercise detail is no longer available.');
    }
  }

  async function handleAiActions(actions: AiUiAction[]) {
    for (const action of actions) {
      switch (action.type) {
        case 'openWorkout': {
          const wid = action.payload.workoutId as string | undefined;
          if (wid) {
            try {
              const session = await api.getWorkout(wid);
              if (session) setDetail(session);
            } catch {
              setActionError("That workout is no longer available. Refresh and try again.");
            }
          }
          break;
        }
        case 'openExercise': {
          const slugOrId = (action.payload.slug ?? action.payload.exerciseId) as string | undefined;
          if (slugOrId) {
            const match = data?.exercises.find(e => e.slug === slugOrId || e.id === slugOrId);
            if (match) await openExercise(match.id);
            else if (typeof action.payload.exerciseId === 'string') await openExercise(action.payload.exerciseId);
            else setTab('exercises');
          }
          break;
        }
        case 'openProgram':
          setTab('program');
          break;
        case 'openHistory':
          setTab('overview');
          break;
        case 'openActiveWorkout':
          if (data?.activeWorkout?.active) setTraining(true);
          break;
        // Ask AI only ever opens a screen: a session starts from a Start button the lifter taps.
        case 'openAddWorkoutDraft':
          setTab('program');
          break;
      }
    }
  }

  return <>{restTimerDriver}<AppContexts app={app}><div className="app-shell">
    <SideNav
      tab={tab}
      onTab={setTab}
      action={dockAction}
      actionBusy={starting}
      onAction={runDockAction}
      aiOpen={isAiOpen}
      onAskAi={() => setIsAiOpen(true)}
      onSettings={() => setTab('settings')}
      displayName={data.account.displayName}
    />

    {preview && <Suspense fallback={null}><WorkoutPreviewModal key={`${data.account.id}:${preview.id}`}
      templateId={preview.id} name={preview.name} exercises={data.exercises} onClose={() => setPreview(null)}
      savedWorkout={prepared?.templateId === preview.id ? prepared : null} live={online && !app.unconfirmed}
      unit={data.preferences.unit} defaultRestSeconds={data.preferences.restSeconds ?? 90}
      onStart={(id, useSavedPlan) => { setPreview(null); void start(id, useSavedPlan); }} /></Suspense>}
    {connectingWorkout}
    {!training && recovery && (recovery.pendingStart !== undefined || recovery.operations.length > 0) && <Suspense fallback={null}><BackgroundWorkoutSync app={app}
      onFinished={completion.onWorkoutFinish}
      onFinishReview={handleFinishReview}
      onConflict={handleFinishConflict}
      onDetached={() => setToast('The plan changed. Your workout will be saved separately.')} /></Suspense>}

    <div className="workspace">
      {(pullToRefresh.pull > 0 || pullToRefresh.refreshing) && <div className={`pull-refresh ${pullToRefresh.ready || pullToRefresh.refreshing ? 'ready' : ''}`.trim()}
        style={{ height: pullToRefresh.refreshing ? 48 : pullToRefresh.pull }} role="status" aria-label={pullToRefresh.refreshing ? 'Refreshing' : 'Pull to refresh'}>
        <RefreshCw size={18} className={pullToRefresh.refreshing ? 'spin' : undefined} style={{ transform: `rotate(${pullToRefresh.pull * 3}deg)` }} />
      </div>}
      <header className="topbar">
        <a className="brand mobile-brand" href="#" onClick={e => { e.preventDefault(); setTab('overview'); }}><img src="/favicon.svg" alt="" />Workout</a>
        <div className="topbar-actions">
          {/* A fixed slot: the status fades in and out without moving anything around it. */}
          <span className={`device-status save-indicator ${showSaveStatus ? 'visible' : ''}`.trim()} role="status">
            {showSaveStatus && <SaveStatus state={status.state} online={online} />}
          </span>
          <Button variant="tertiary" className={`settings-icon ${isAiOpen ? 'selected' : ''}`.trim()} aria-label="Ask AI" aria-expanded={isAiOpen} onClick={() => setIsAiOpen(true)}><Sparkles size={19} /></Button>
          <Button variant="tertiary" className={`settings-icon ${tab === 'settings' ? 'selected' : ''}`.trim()} aria-label="Settings" aria-current={tab === 'settings' ? 'page' : undefined} onClick={() => setTab('settings')}><Settings size={19} /></Button>
        </div>
      </header>

      <main>
        {/* Settings reports its own failed preference save beside Retry and Revert, so the page never shows it twice. */}
        {status.state === 'failed' && !(tab === 'settings' && app.preferencePending) && <CardFeedback className="shell-banner"
          message={status.message || 'A change could not be saved.'}
          actions={<Button variant="secondary" onClick={() => void app.reload()}><RefreshCw size={15} aria-hidden="true" />Refresh</Button>} />}
        {recovery && data.account.id === recovery.accountId && data.activeWorkout?.active && data.activeWorkout.id !== recovery.sessionId &&
          hasUnresolvedRecovery(recovery) && <CardFeedback tone="warning" className="shell-banner"
          message="An earlier workout has local changes that need review. They have not been applied to the current workout."
          action={{ label: 'Review saved workout', onClick: () => { setReviewRecovery(true); setTraining(true); } }} />}
        {(!online || (app.unconfirmed && !loading)) && <CardFeedback tone="info" icon={WifiOff} className="shell-banner"
          message={prepared && outdated ? 'Offline. Showing saved data; saved targets use older history.' : prepared || recovery ? 'Offline. Showing saved data; your workout is ready.' : 'Offline. Showing saved data on this device.'}
          actions={<Button variant="tertiary" onClick={() => void app.reload()}><RefreshCw size={15} aria-hidden="true" />Retry</Button>} />}
        {actionError && <CardFeedback className="shell-banner" title="Could not complete this action" message={actionError} action={{ label: 'Dismiss', onClick: () => setActionError('') }} />}
        {tab === 'overview' && <Suspense fallback={null}><InstallAppCard /></Suspense>}

        {app.resourceError && <CardFeedback tone="warning" className="shell-banner" title="Could not load this view" message={app.resourceError}
          action={{label:'Retry',onClick:()=>void app.ensureResources(neededResources),disabled:loading}}/>}
        <MotionScene sceneKey={tab}>
        {!resourcesReady ? (
          <ViewSkeleton view={tab} label={viewLabel} section={Boolean(settingsSection)} />
        ) : (
          <ErrorBoundary key={tab} inlineView onRetryView={retryFailedTabs} preserveWorkout={Boolean(training || workoutSession?.active || startingName || app.queue.unsaved)}>
          <Suspense fallback={<ViewSkeleton view={tab} label={viewLabel} section={Boolean(settingsSection)} />}>
            {tab === 'overview' && <Dashboard data={data} unconfirmed={app.unconfirmed} onProgram={() => setTab('program')}
                onImport={openImport} onSession={setDetail} onResume={() => setTraining(true)} onChanged={app.reload}
                onExercise={id => { void openExercise(id); }} onStart={previewWorkout} />}
            {tab === 'program' && <Programs data={data} exercises={data.exercises} onStart={start} onStartEmpty={() => { void start(null); }} onPreview={previewWorkout} onImport={openImport} onChanged={app.reload} onSession={setDetail}
              ensureResources={app.ensureResources}
              onTemplateSaved={saved => { app.setData(current => acknowledgeTemplate(current, saved.id, saved)); setToast(`${saved.name} saved.`); }}
              onTemplateDeleted={id => app.setData(current => acknowledgeTemplate(current, id, null))} />}
            {tab === 'import' && <ImportReview exercises={data.exercises} imports={data.imports}
              onBack={() => setTab('program')} onChanged={app.reload} notify={setToast} />}
            {tab === 'body' && <MuscleBalanceView accountId={data.account.id} unconfirmed={app.unconfirmed} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone} refreshKey={data.resourceVersions?.history} onExercise={id => { void openExercise(id); }} />}
            {tab === 'exercises' && <ExerciseLibrary exercises={data.exercises} unit={data.preferences.unit} onOpen={setExerciseDetail} onChanged={app.reload} />}
            {tab === 'settings' && <SettingsView section={settingsSection} onSection={setSettingsSection} account={data.account} preferences={data.preferences} devicePreferences={app.devicePreferences} onCatalogChanged={async () => { await app.reload(); await app.ensureResources(['catalog'], true); }}
              version={__APP_VERSION__}
              onDevicePreferences={app.setDevicePreferences} onPreferences={app.savePreferences} notify={setToast} onSignOut={async () => { await app.signOut(); }}
              preferencePending={app.preferencePending} onRetryPreferences={app.retryPreferences} onRevertPreferences={app.revertPreferences} />}
          </Suspense></ErrorBoundary>
        )}
        </MotionScene>
      </main>
    </div>
    <BottomNav tab={tab} onTab={setTab} action={dockAction} actionBusy={starting} onAction={runDockAction} actionProgress={workoutSession?.active ? loggedWorkingShare(workoutSession) : null} />

    {workoutSession?.active && !training && !finishPending && !detail && tab !== 'overview' && restState && <Suspense fallback={null}>
      <ResumeWorkoutButton session={workoutSession} rest={restState} onResume={() => setTraining(true)} />
    </Suspense>}

    {(startingName !== null || (training && workoutSession)) && (
      <Suspense fallback={null}>
        <WorkoutSheet title={training && workoutSession ? workoutSession.name : (startingName ?? '')} continues={sheetContinues}
          onClose={() => { if (training) setTraining(false); else { startCancelled.current = true; setStartingName(null); } }}>
          {training && workoutSession ? (
            <Workout session={workoutSession} wrapModal={false} continues={sheetContinues} accountId={data.account.id} isAccountCurrent={app.isAccountCurrent}
              preferences={data.preferences} onCatalogNeeded={() => app.ensureResources(['catalog'], true)} exercises={data.exercises} queue={app.queue}
              online={online && !app.unconfirmed} recovery={recovery?.sessionId === workoutSession.id ? recovery : null} recoveryStore={app.recoveryStore}
              onRecoveryChange={record => { app.setRecovery(record); if (!record) setReviewRecovery(false); }} onSaved={completion.onWorkoutSaved} onClose={() => setTraining(false)}
              advance={{ nextExercise: app.devicePreferences.autoAdvance, supersetPartner: app.devicePreferences.supersetAdvance }}
              notificationSetLogging={app.devicePreferences.notificationSetLogging}
              onCatalogChanged={async () => { await app.reload(); await app.ensureResources(['catalog'], true); }} onOpenExercise={id => { void openExercise(id); }}
              onFinish={completion.onWorkoutFinish} onFinishReview={handleFinishReview} onConflict={handleFinishConflict}
              onDiscard={async () => { app.queue.clear(); app.setActiveWorkout(null); setTraining(false); await app.reload(); }} />
          ) : null}
        </WorkoutSheet>
      </Suspense>
    )}

    <Suspense fallback={null}>
    {detail && <SessionDetail session={detail} preferences={data.preferences} exercises={data.exercises}
      catalogLoading={detailCatalogLoading} justFinished={detail.id === finishedId} sync={detailSync} onReviewSync={reviewFinishSync} onClose={completion.closeDetail}
      onExercise={id => { void openExercise(id); }}
      onRepeat={repeatableTemplateId(detail) ? () => { const id = repeatableTemplateId(detail)!; completion.closeDetail(); previewWorkout(id); } : undefined} />}
    {exerciseDetail && <ExerciseDetailModal exercise={exerciseDetail} unit={data.preferences.unit} onClose={() => setExerciseDetail(null)} onChanged={async () => { await app.reload(); await app.ensureResources(['catalog'], true); }} />}
    {appUpdate.ready && !training && !workoutSession?.active && <div className="update-banner" role="status">
      <span className="update-banner-copy"><RefreshCw size={15} aria-hidden="true" />A new version of Workout is ready.</span>
      <Button variant="primary" onClick={appUpdate.apply}>Reload</Button>
    </div>}
    </Suspense>
    {toast && <ShellToast message={toast} />}
    {isAiOpen && <Suspense fallback={null}><AiAssistantPanel
      isOpen={isAiOpen}
      onClose={() => setIsAiOpen(false)}
      onActions={handleAiActions}
      invocation={aiInvocation}
      onInvocationConsumed={() => setAiInvocation(null)}
      surface={tab}
      trainedExercises={data?.progress?.exercises}
    /></Suspense>}
  </div></AppContexts></>;
}
