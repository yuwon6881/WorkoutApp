import { useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { Button } from './Button';
import { LiftLoader } from './LiftLoader';
import { StartupScreen } from './StartupScreen';
import './CardFeedback.css';

/// The whole page, for a device with nothing saved to open while the server cannot be reached. It
/// goes away by itself once the server answers (app/useConnection.ts).
export function ConnectionRecovery({ onRetry }: { onRetry: () => Promise<void> }) {
  const [retrying, setRetrying] = useState(false);

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    try { await onRetry(); }
    finally { setRetrying(false); }
  }

  return <StartupScreen className="startup-recovery connection-recovery"><div role="status" className="startup-recovery-copy">
    <WifiOff size={28} className="connection-recovery-icon" aria-hidden="true" />
    <h1 id="startup-heading">Can’t connect</h1>
    <p>Trying again by itself.</p>
    </div>
    <div className="recovery-actions">
      <Button variant="secondary" disabled={retrying} aria-busy={retrying} onClick={() => void retry()}>
        {retrying ? <LiftLoader size="sm" /> : <RefreshCw size={16} aria-hidden="true" />}
        Try again
      </Button>
    </div>
  </StartupScreen>;
}
