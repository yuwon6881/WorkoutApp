import { useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { Button } from './ui/Button';

/// Long enough to be seen turning, so a try that fails at once still shows it was made.
const SEEN_MS = 700;

/// The app's one sign that the server cannot be reached. The app keeps trying by itself; pressing
/// this only tries now.
export function OfflineStatus({ onRetry }: { onRetry: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);

  async function retry() {
    if (asking) return;
    setAsking(true);
    try { await Promise.all([onRetry(), new Promise(resolve => setTimeout(resolve, SEEN_MS))]); }
    finally { setAsking(false); }
  }

  return <Button variant="tertiary" className="offline-status" aria-label="Offline. Try again" aria-busy={asking} onClick={() => void retry()}>
    {asking ? <RefreshCw size={14} className="spin" aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />}Offline
  </Button>;
}
