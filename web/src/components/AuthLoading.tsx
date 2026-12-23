import { Skeleton } from './ui/Skeleton';
import { StartupScreen } from './ui/StartupScreen';
import { useSkeletonHandoff } from '../lib/skeletonHandoff';

/// What the sign-in card says before anything can be pressed. Auth.tsx loads on its own, so its
/// placeholder writes the same words and only the parts below them are still to come.
export function SignInIntro() {
  return <>
    <p className="eyebrow">Your training space</p>
    <h1 id="startup-heading">Sign in to Workout</h1>
    <p className="startup-description">Use your Fitness Account to access your programs, record your workouts, and follow your progress across devices.</p>
  </>;
}

export function AuthLoading() {
  useSkeletonHandoff();
  return (
    <StartupScreen className="startup-login auth-loading">
      <SignInIntro />
      <span className="sr-only" role="status">Opening sign-in…</span>
      <div className="startup-features" aria-hidden="true">{[0, 1, 2].map(tile => <Skeleton key={tile} className="startup-feature-skeleton" />)}</div>
      <Skeleton className="startup-submit-skeleton" aria-hidden="true" />
      <p className="startup-registration">New to Workout? You can create an account on the next screen.</p>
    </StartupScreen>
  );
}
