import { memo, useMemo, type ComponentProps } from 'react';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import { OfflineMessage } from '../components/ui/OfflineMessage';
import { ViewSkeleton } from '../components/ViewSkeleton';
import type { FinishSync } from '../lib/backgroundSyncRetry';
import type { SettingsSectionId } from '../lib/settingsSections';
import { CoveredPageContext } from '../lib/coveredPage';
import { acknowledgeTemplate } from '../lib/templateAcknowledgement';
import { localDate } from '../lib/localDate';
import type { AppResource, Exercise, Session, Template } from '../types';
import { Dashboard, ExerciseLibrary, MuscleBalanceView, Programs, SettingsView } from './lazyViews';
import { NAV } from './navigation';
import type { AppState } from './useApp';
import { useSettledWhile } from './useSettledWhile';
import { useSteadyActions } from './useSteadyActions';
import type { Tab } from './useTabNavigation';

/// What a page reads from the server before it can be drawn.
export function pageResources(tab: Tab): AppResource[] {
  return tab === 'program' ? ['catalog', 'programs', 'templates'] : tab === 'exercises' ? ['catalog'] : [];
}

/// The page under the shell. While the open workout covers it, it follows a little behind and its clocks
/// stand still (useSettledWhile.ts, lib/coveredPage.ts): a tick is the workout's alone.
export function TabPage({ covered, ...page }: ComponentProps<typeof PageView> & { covered: boolean }) {
  const shown = useSettledWhile(covered, page);
  return <CoveredPageContext value={covered}><PageView {...(shown.tab === page.tab ? shown : page)} /></CoveredPageContext>;
}

/// Each page is drawn again only when what it shows changes: a pop-up over it, a toast or the rest timer
/// are the shell's own, and redrawing a page for them held up the pop-up.
const PageView = memo(function PageView({ app, tab, section, ready, openWorkout, unconfirmed, finished, finishSync, preserveWorkout, ...shell }: {
  app: AppState;
  tab: Tab;
  section: SettingsSectionId | null;
  /** What the page reads from the server is here. */
  ready: boolean;
  openWorkout: Session | null;
  unconfirmed: boolean;
  /** Finished here and not yet on the server. */
  finished: Session | null;
  finishSync: FinishSync | null;
  preserveWorkout: boolean;
  setTab: (tab: Tab) => void;
  setSection: (section: SettingsSectionId | null) => void;
  notify: (message: string) => void;
  openWorkoutSheet: () => void;
  openSession: (session: Session) => void;
  openExercise: (id: string) => void;
  openExerciseDetail: (exercise: Exercise) => void;
  previewWorkout: (templateId: string, asNext?: boolean) => void;
  start: (templateId: string | null) => void;
  refreshCatalog: () => Promise<void>;
}) {
  const data = app.data!;
  const act = useSteadyActions({
    onSection: shell.setSection,
    onAddFromPdf: () => shell.setSection('connections'),
    onProgram: () => shell.setTab('program'),
    notify: shell.notify,
    onResume: shell.openWorkoutSheet,
    onSession: shell.openSession,
    onExercise: shell.openExercise,
    onOpen: shell.openExerciseDetail,
    onPreview: (id: string) => shell.previewWorkout(id),
    onPreviewNext: (id: string) => shell.previewWorkout(id, true),
    onStart: shell.start,
    onStartEmpty: () => shell.start(null),
    onCatalogChanged: shell.refreshCatalog,
    onChanged: () => app.reloadAfterChange(),
    ensureResources: app.ensureResources,
    onData: app.setData,
    onTemplateSaved: (saved: Template) => {
      app.setData(current => acknowledgeTemplate(current, saved.id, saved));
      shell.notify(`${saved.name} saved.`);
    },
    onTemplateStored: (stored: Template) => app.setData(current => acknowledgeTemplate(current, stored.id, stored)),
    onTemplateDeleted: (id: string) => app.setData(current => acknowledgeTemplate(current, id, null)),
    onDevicePreferences: app.setDevicePreferences,
    onPreferences: app.savePreferences,
    onRetryPreferences: app.retryPreferences,
    onRevertPreferences: app.revertPreferences,
    onSignOut: () => app.signOut()
  });
  const label = NAV.find(item => item.id === tab)?.label ?? 'Settings';
  const placeholder = useMemo(() => <ViewSkeleton view={tab} label={label} section={Boolean(section)} />, [tab, label, Boolean(section)]);
  const overview = useMemo(() => ({ ...data, activeWorkout: openWorkout }), [data, openWorkout]);
  const waiting = useMemo(() => finished && {
    name: finished.name, sync: finishSync, onView: () => act.onSession(finished), onReview: act.onResume
  }, [finished, finishSync, act]);

  if (!ready && app.offline) return <>
    <div className="page-heading"><h1 data-page-heading tabIndex={-1}>{label}</h1></div>
    <section className="panel"><OfflineMessage>{`${label} load here when you’re back online.`}</OfflineMessage></section>
  </>;
  if (!ready) return placeholder;
  return <ErrorBoundary key={tab} inlineView preserveWorkout={() => preserveWorkout || app.queue.unsaved}>
    {tab === 'overview' && <Dashboard placeholder={placeholder} data={overview} today={localDate(new Date())} unconfirmed={unconfirmed}
      onProgram={act.onProgram} onSession={act.onSession} onResume={act.onResume} onChanged={act.onChanged} onData={act.onData}
      onExercise={act.onExercise} onStart={act.onPreviewNext} waiting={waiting} />}
    {tab === 'program' && <Programs placeholder={placeholder} data={data} exercises={data.exercises} onStart={act.onStart} onStartEmpty={act.onStartEmpty}
      onPreview={act.onPreview} onAddFromPdf={act.onAddFromPdf} onChanged={act.onChanged} onData={act.onData} onSession={act.onSession}
      ensureResources={act.ensureResources} onTemplateSaved={act.onTemplateSaved} onTemplateStored={act.onTemplateStored}
      notify={act.notify} onTemplateDeleted={act.onTemplateDeleted} />}
    {tab === 'body' && <MuscleBalanceView placeholder={placeholder} accountId={data.account.id} unconfirmed={unconfirmed}
      timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone} refreshKey={data.resourceVersions?.history} onExercise={act.onExercise} />}
    {tab === 'exercises' && <ExerciseLibrary placeholder={placeholder} exercises={data.exercises} unit={data.preferences.unit}
      onOpen={act.onOpen} onChanged={act.onChanged} />}
    {tab === 'settings' && <SettingsView placeholder={placeholder} section={section} onSection={act.onSection} account={data.account}
      preferences={data.preferences} devicePreferences={app.devicePreferences} onCatalogChanged={act.onCatalogChanged}
      version={__APP_VERSION__} onDevicePreferences={act.onDevicePreferences} onPreferences={act.onPreferences} notify={act.notify}
      onSignOut={act.onSignOut} preferencePending={app.preferencePending}
      onRetryPreferences={act.onRetryPreferences} onRevertPreferences={act.onRevertPreferences} />}
  </ErrorBoundary>;
});
