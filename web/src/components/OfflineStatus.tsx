import { useState } from 'react';
import { WifiOff } from 'lucide-react';
import { Button } from './ui/Button';
import { LiftLoader } from './ui/LiftLoader';

/// Long enough for the loader to be seen, so a try that fails at once still shows it was made.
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
    {asking ? <LiftLoader size="sm" /> : <WifiOff size={14} aria-hidden="true" />}Offline
  </Button>;
}
