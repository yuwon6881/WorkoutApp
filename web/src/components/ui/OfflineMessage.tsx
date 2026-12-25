import { WifiOff } from 'lucide-react';

/// What a view with nothing saved on this device shows while the server cannot be reached. The top
/// bar already says the app is offline and offers another try, so this only names what is missing.
export function OfflineMessage({ children }: { children: string }) {
  return <div className="empty-message" role="status">
    <WifiOff size={26} aria-hidden="true" />
    <h3>Not on this device yet</h3>
    <p>{children}</p>
  </div>;
}
