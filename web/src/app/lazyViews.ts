import { createElement, lazy, memo, useSyncExternalStore, type ComponentType } from 'react';
import { featureStylesReady } from '../lib/featureStyles';
import { viewReadCache } from '../lib/viewReadCache';
import { CodePart, partComponent } from './codePart';

/// Everything but the first screen also needs the feature styles, asked for along with its code.
const withStyles = <M>(fetchModule: () => Promise<M>) => Promise.all([fetchModule(), featureStylesReady()]).then(([module]) => module);
const feature = <M>(fetchModule: () => Promise<M>) => new CodePart(() => withStyles(fetchModule));

// What each page and pop-up is fetched with. Overview warms alongside authentication, the rest once the
// app is idle (useWarmParts.ts) or on the press that asks for one, whichever comes first.
const parts = {
  overview: new CodePart(() => import('../components/Dashboard')),
  trainingCalendar: new CodePart(() => import('../components/TrainingCalendar')),
  workoutHistory: new CodePart(() => import('../components/WorkoutHistory')),
  auth: new CodePart(() => import('../components/Auth')),
  programs: feature(() => import('../components/Programs')),
  settings: feature(() => import('../components/Settings')),
  exercises: feature(() => import('../components/Exercises')),
  muscles: feature(() => import('../components/MuscleBalanceView')),
  sessionDetail: feature(() => import('../components/SessionDetail')),
  calendarSheet: feature(() => import('../components/CalendarMonthSheet')),
  askAi: feature(() => import('../components/AiAssistantPanel')),
  workout: feature(() => import('../components/WorkoutRecoveryBoundary')),
  workoutSheet: feature(() => import('../components/WorkoutSheet')),
  workoutPreview: feature(() => import('../components/WorkoutPreviewModal')),
  plateCalculator: feature(() => import('../components/PlateCalculator')),
  offlineRecovery: feature(() => import('../components/OfflineRecoveryShell')),
  startupWorkout: new CodePart(() => import('../components/StartupWorkoutDialog')),
  resumeWorkout: new CodePart(() => import('../components/ResumeWorkoutButton')),
  shellRestTimer: new CodePart(() => import('./ShellRestTimer')),
  backgroundWorkoutSync: new CodePart(() => import('./BackgroundWorkoutSync'))
};
export type LazyView = keyof typeof parts;

const savedReads = (listener: () => void) => viewReadCache.subscribe(listener);
const savedReadsRevision = () => viewReadCache.getRevision();

/// A page under the tabs is drawn again only when what it is given changes (TabPage.tsx), and when the
/// reads saved on this device arrive or are cleared: its parts look those up as they are drawn.
function tabPage<P extends object>(Part: ComponentType<P>) {
  return memo(function Page(props: P) {
    useSyncExternalStore(savedReads, savedReadsRevision, savedReadsRevision);
    return createElement(Part, props);
  });
}

export const Dashboard = tabPage(partComponent(parts.overview, module => module.Dashboard));
export const Programs = tabPage(partComponent(parts.programs, module => module.Programs));
export const SettingsView = tabPage(partComponent(parts.settings, module => module.SettingsView));
export const ExerciseLibrary = tabPage(partComponent(parts.exercises, module => module.ExerciseLibrary));
export const MuscleBalanceView = tabPage(partComponent(parts.muscles, module => module.MuscleBalanceView));
export const TrainingCalendar = partComponent(parts.trainingCalendar, module => module.TrainingCalendar);
export const WorkoutHistory = partComponent(parts.workoutHistory, module => module.WorkoutHistory);
export const Auth = partComponent(parts.auth, module => module.Auth);
export const ExerciseDetailModal = partComponent(parts.exercises, module => module.ExerciseDetailModal);
export const SessionDetail = partComponent(parts.sessionDetail, module => module.SessionDetail);
export const CalendarMonthSheet = partComponent(parts.calendarSheet, module => module.CalendarMonthSheet);
export const AiAssistantPanel = partComponent(parts.askAi, module => module.AiAssistantPanel);
export const Workout = partComponent(parts.workout, module => module.Workout);
export const WorkoutSheet = partComponent(parts.workoutSheet, module => module.WorkoutSheet);
export const WorkoutPreviewModal = partComponent(parts.workoutPreview, module => module.WorkoutPreviewModal);
export const PlateCalculator = partComponent(parts.plateCalculator, module => module.PlateCalculator);
export const StartupWorkoutDialog = partComponent(parts.startupWorkout, module => module.default);
// Shown only while a workout is minimized; warmed as soon as the account has one in progress.
export const ResumeWorkoutButton = partComponent(parts.resumeWorkout, module => module.ResumeWorkoutButton);
export const BackgroundWorkoutSync = partComponent(parts.backgroundWorkoutSync, module => module.default);
export const OfflineRecoveryShell = partComponent(parts.offlineRecovery, module => module.OfflineRecoveryShell);
// Nobody asked for these two questions, so a download that fails leaves them for the next time the app is opened.
export const NewerPlanPrompt = lazy(() => withStyles(() => import('../components/NewerPlanPrompt')).catch(() => ({ default: () => null })));
export const PlanReviewPrompt = lazy(() => withStyles(() => import('../components/PlanReviewPrompt')).catch(() => ({ default: () => null })));
// Only an installed app on a phone is pulled to refresh, and until this is here a pull does nothing.
export const PullToRefresh = lazy(() => import('../components/PullToRefresh').then(module => ({ default: module.PullToRefresh })).catch(() => ({ default: () => null })));
// The rest timer, alarm and rest-alert scheduling serve only a workout in progress, so the shell
// mounts them beside the first screen instead of carrying them in the entry chunk.
export const ShellRestTimer = lazy(() => parts.shellRestTimer.load().then(module => ({ default: module.ShellRestTimer })));

export function prefetchView(view: LazyView) { void parts[view].load().catch(() => undefined); }

/// Resolves once a view's code is here (at once when it already is), so a surface can open without
/// a wait. A failed load still resolves; the view then reports the failure itself.
export function viewReady(view: LazyView): Promise<void> {
  return parts[view].load().then(() => undefined, () => undefined);
}
