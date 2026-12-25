import { RefreshCw } from 'lucide-react';
import type { AppState } from '../app/useApp';
import { retryableFailure } from '../lib/backgroundSyncRetry';
import { hasUnresolvedRecovery } from '../lib/workoutRecoveryComparison';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';

/// The shell's cards: only what waits for a decision. A server that cannot be reached is not one of
/// them, since the app keeps trying by itself and the top bar says so (OfflineStatus.tsx).
export function ShellBanners({ app, inSettings, finishPending, finishShown, actionError, onDismissAction, onReviewWorkout, onRetryView }: {
  app: AppState;
  inSettings: boolean;
  /** A finished workout is still on its way, and is sent again without anyone's help. */
  finishPending: boolean;
  /** Overview's own card says what became of it. */
  finishShown: boolean;
  actionError: string;
  onDismissAction: () => void;
  onReviewWorkout: () => void;
  onRetryView: () => void;
}) {
  const { data, recovery, status } = app;
  // Settings reports its own failed preference save beside Retry and Revert, so the page never shows it twice.
  const refused = status.state === 'failed' && !(inSettings && app.preferencePending) && !(finishPending && (finishShown || retryableFailure(status)));
  const earlierWorkout = data?.activeWorkout?.active && recovery?.accountId === data.account.id
    && data.activeWorkout.id !== recovery.sessionId && hasUnresolvedRecovery(recovery);
  return <>
    {refused && <CardFeedback className="shell-banner"
      message={status.message || 'A change could not be saved.'}
      actions={<Button variant="secondary" onClick={() => void app.reload()}><RefreshCw size={15} aria-hidden="true" />Refresh</Button>} />}
    {earlierWorkout && <CardFeedback tone="warning" className="shell-banner"
      message="An earlier workout has local changes that need review. They have not been applied to the current workout."
      action={{ label: 'Review saved workout', onClick: onReviewWorkout }} />}
    {actionError && <CardFeedback className="shell-banner" title="Could not complete this action" message={actionError}
      action={{ label: 'Dismiss', onClick: onDismissAction }} />}
    {app.resourceError && !app.offline && <CardFeedback tone="warning" className="shell-banner" title="Could not load this view" message={app.resourceError}
      action={{ label: 'Retry', onClick: onRetryView, disabled: app.loading }} />}
  </>;
}
