import { createElement, lazy, type ComponentType } from 'react';

// Overview warms alongside authentication; optional screens load on intent.
const loaders = {
  overview: () => import('../components/Dashboard'),
  auth: () => import('../components/Auth'),
  programs: () => import('../components/Programs'),
  settings: () => import('../components/Settings'),
  exercises: () => import('../components/Exercises'),
  importReview: () => import('../components/Import'),
  muscles: () => import('../components/MuscleBalanceView'),
  sessionDetail: () => import('../components/SessionDetail'),
  workout: () => import('../components/WorkoutRecoveryBoundary'),
  workoutSheet: () => import('../components/WorkoutSheet'),
  workoutPreview: () => import('../components/WorkoutPreviewModal'),
  resumeWorkout: () => import('../components/ResumeWorkoutButton'),
  shellRestTimer: () => import('./ShellRestTimer'),
  backgroundWorkoutSync: () => import('./BackgroundWorkoutSync')
};
type View = keyof typeof loaders;
export type LazyView = View;
type Loaded = { [K in View]?: Awaited<ReturnType<(typeof loaders)[K]>> };
const loaded: Loaded = {};

function load<K extends View>(view: K): ReturnType<(typeof loaders)[K]> {
  return loaders[view]().then(module => { loaded[view] = module as Loaded[K]; return module; }) as ReturnType<(typeof loaders)[K]>;
}

/// A view that may already have been fetched by intent (a press, a hover, the Start tap). React
/// suspends a lazy component on its first render even when its module is here, and React 19 holds a
/// revealed boundary for about 300 ms, so a warmed view hands React an already-resolved thenable and
/// renders in the same frame instead.
function instantLazy<K extends View, P extends object>(view: K, pick: (module: NonNullable<Loaded[K]>) => ComponentType<P>) {
  return lazy((): Promise<{ default: ComponentType<P> }> => {
    const ready = loaded[view];
    if (ready) {
      const resolved = { default: pick(ready as NonNullable<Loaded[K]>) };
      return { then: (resolve: (value: typeof resolved) => void) => resolve(resolved) } as unknown as Promise<typeof resolved>;
    }
    return load(view).then(module => ({ default: pick(module as NonNullable<Loaded[K]>) }));
  });
}

/// Browser module maps also remember failed downloads. A retry of the same built module uses
/// a new URL identity, while normal navigation still uses Vite's preload and static asset cache.
const failedTabs = new Set<() => void>();
export function retryFailedTabs() {
  for (const reset of failedTabs) reset();
  failedTabs.clear();
}

function retryableTab<K extends View, P extends object>(view: K, pick: (module: NonNullable<Loaded[K]>) => ComponentType<P>) {
  let failedUrl: URL | undefined;
  let attempt = 0;
  const create = () => lazy(async () => {
    try {
      let module = loaded[view];
      if (!module && failedUrl) {
        failedUrl.searchParams.set('retry', String(++attempt));
        module = await import(/* @vite-ignore */ failedUrl.href) as Loaded[K];
        loaded[view] = module;
      }
      module ??= await load(view) as Loaded[K];
      return { default: pick(module as NonNullable<Loaded[K]>) };
    } catch (error) {
      if (!failedUrl && error instanceof Error && typeof location !== 'undefined') {
        const script = error.message.match(/dynamically imported module:\s*(\S+\.js)(?:[?#]\S*)?$/i)?.[1];
        if (script) {
          const url = new URL(script, location.href);
          if (url.origin === location.origin && /^\/assets\/[^/]+\.js$/.test(url.pathname)) failedUrl = url;
        }
      }
      failedTabs.add(reset);
      throw error;
    }
  });
  let Current = create();
  const reset = () => { Current = create(); };
  return (props: P) => createElement(Current, props);
}

export const Dashboard = retryableTab('overview', module => module.Dashboard);
export const Auth = lazy(() => load('auth').then(module => ({ default: module.Auth })));

export const Programs = retryableTab('programs', module => module.Programs);
export const SettingsView = retryableTab('settings', module => module.SettingsView);
export const ExerciseLibrary = retryableTab('exercises', module => module.ExerciseLibrary);
export const ExerciseDetailModal = lazy(() => load('exercises').then(module => ({ default: module.ExerciseDetailModal })));
export const ImportReview = retryableTab('importReview', module => module.ImportReview);
export const MuscleBalanceView = retryableTab('muscles', module => module.MuscleBalanceView);
export const SessionDetail = instantLazy('sessionDetail', module => module.SessionDetail);
export const Workout = instantLazy('workout', module => module.Workout);
// Warmed at idle and opened on the Start tap itself.
export const WorkoutSheet = instantLazy('workoutSheet', module => module.WorkoutSheet);
export const WorkoutPreviewModal = instantLazy('workoutPreview', module => module.WorkoutPreviewModal);
// Shown only while a workout is minimized; warmed as soon as the account has one in progress.
export const ResumeWorkoutButton = instantLazy('resumeWorkout', module => module.ResumeWorkoutButton);
// The rest timer, alarm and rest-alert scheduling serve only a workout in progress, so the shell
// mounts them beside the first screen instead of carrying them in the entry chunk.
export const ShellRestTimer = lazy(() => load('shellRestTimer').then(module => ({ default: module.ShellRestTimer })));
export const BackgroundWorkoutSync = instantLazy('backgroundWorkoutSync', module => module.default);

export function prefetchView(view: View) { void load(view).catch(() => undefined); }

/// Resolves once a view's code is here (at once when it already is), so a surface can open without
/// suspending. A failed load still resolves; the lazy view then reports the failure itself.
export function viewReady(view: View): Promise<void> {
  return loaded[view] ? Promise.resolve() : load(view).then(() => undefined, () => undefined);
}
