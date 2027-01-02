import type { AppUpdate } from '../app/useAppUpdate';
import { Button } from './ui/Button';

/// A new version of the web app, offered from the top bar so that nothing on the page is covered or
/// moves for it. It waits quietly: closing the app brings the new version too.
export function AppUpdateButton({ update }: { update: AppUpdate }) {
  const word = update.applying ? 'Updating' : 'Update';
  return <Button presentation="plain" className="update-button" aria-label={`${word} app`} aria-busy={update.applying}
    title="A new version of Workout is ready" onClick={update.apply}><span>{word}</span></Button>;
}
