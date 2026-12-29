import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw, WifiOff } from 'lucide-react';
import { reloadWithFreshShell } from '../../lib/freshShell';
import { Button } from './Button';
import { LiftLoader } from './LiftLoader';
import { StartupScreen } from './StartupScreen';
import { CardFeedback } from './CardFeedback';
import './CardFeedback.css';

const RELOAD_FLAG = 'workout-chunk-reload';
// Hashed scripts and stylesheets both disappear in a deploy: a lazy view's stylesheet fails through
// lib/featureStyles.ts (or Vite's CSS preload) just as its script does.
const CHUNK_FAILURE = /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|Unable to preload CSS|could not load its styles/i;

/// A missing file while online means the page is older than the deployment. Offline, the same failure
/// is the connection, which a reload cannot fix.
export const isStaleVersionError = (error: Error): boolean =>
  CHUNK_FAILURE.test(error.message) && (typeof navigator === 'undefined' || navigator.onLine !== false);

// A failed import can keep failing after a reload. Bound automatic retries for one build, while
// allowing a later deployment or a later attempt in the same tab to recover on its own.
export function shouldReloadStaleVersion(storage: Pick<Storage, 'getItem' | 'setItem'>, version: string, now: number): boolean {
  const prior = storage.getItem(RELOAD_FLAG);
  const [previousVersion, previousTime] = (prior ?? '').split('|');
  const elapsed = now - Number(previousTime);
  if (previousVersion === version && elapsed >= 0 && elapsed < 60_000) return false;
  storage.setItem(RELOAD_FLAG, `${version}|${now}`);
  return true;
}

function reloadOnceForNewVersion(): boolean {
  try {
    const version = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'unknown';
    if (!shouldReloadStaleVersion(sessionStorage, version, Date.now())) return false;
  } catch {
    return false;
  }
  void reloadWithFreshShell();
  return true;
}

interface BoundaryState {
  failed: boolean;
  reloading: boolean;
  // The running page is older than the deployed one. React.lazy keeps a rejected import, so a plain
  // re-render throws the same error again: only a fresh shell recovers, and Try again would loop.
  stale: boolean;
  detail: string | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode; inlineView?: boolean; preserveWorkout?: boolean; onRetryView?: () => void }, BoundaryState> {
  state: BoundaryState = { failed: false, reloading: false, stale: false, detail: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { failed: true, reloading: false, stale: isStaleVersionError(error), detail: error.message || error.name || null };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (!this.props.preserveWorkout && isStaleVersionError(error) && reloadOnceForNewVersion()) return;
    console.error(error, info.componentStack);
  }

  componentWillUnmount() {
    if (this.state.failed) this.props.onRetryView?.();
  }

  private reload = () => {
    this.setState({ reloading: true });
    void reloadWithFreshShell();
  };

  private reset = () => {
    this.props.onRetryView?.();
    this.setState({ failed: false, reloading: false, stale: false, detail: null });
  };

  render() {
    if (!this.state.failed) return this.props.children;
    const { reloading, stale, detail } = this.state;
    if (this.props.inlineView) {
      const online = typeof navigator === 'undefined' || navigator.onLine !== false;
      return <div className="view-error-panel">
        <CardFeedback
          tone={online ? 'error' : 'info'}
          icon={online ? AlertTriangle : WifiOff}
          title="Could not open this view"
          message={online ? 'Try opening this view again.' : 'Reconnect and try again.'}
          action={{ label: 'Try this view again', onClick: this.reset }}
        />
      </div>;
    }
    return (
      <StartupScreen className="startup-recovery reload-recovery" headingId="reload-heading">
        <div role="alert" className="startup-recovery-copy">
          <span className={`recovery-error-icon${stale ? '' : ' tone-warning'}`} aria-hidden="true">
            {stale ? <RefreshCw size={24} /> : <AlertTriangle size={24} />}
          </span>
          <p className="eyebrow">{stale ? 'App update' : 'View recovery'}</p>
          <h1 id="reload-heading">{stale ? 'A new version is available' : 'This view needs a reload'}</h1>
          <p>An active workout stays saved on this device. Reload to continue where you left off.</p>
          {detail && (
            <details className="card-feedback-detail">
              <summary>Technical detail</summary>
              <p>{detail}</p>
            </details>
          )}
        </div>
        <div className="recovery-actions">
          <Button variant="primary" className="full-width" disabled={reloading} onClick={this.reload}>
            {reloading ? <LiftLoader size="sm" /> : <RotateCcw size={16} />}
            {reloading ? 'Reloading…' : 'Reload workout app'}
          </Button>
          {!stale && <Button variant="secondary" className="full-width" disabled={reloading} onClick={this.reset}>
            Try again
          </Button>}
        </div>
      </StartupScreen>
    );
  }
}
