import type { CSSProperties } from 'react';
import { CircleCheck, Info } from 'lucide-react';
import { useToastPush } from './ui/useToastPush';

/** How long a message stands; its last moments are spent leaving (motion.css). */
export const TOAST_MS = 4500;

/// The shell's short-lived message, under the top bar on phones and tablets and at the foot of a wide
/// window. A confirmation ("… saved.") reads as done; anything else (a blocked action, a notice) as
/// information. A tap or a push up clears it early, since it lies over the page's title meanwhile. Each
/// message is a toast of its own, so a second one comes in and stands its full time too.
export function ShellToast({ message, onClear }: { message: string; onClear: (message: string) => void }) {
  const push = useToastPush(() => onClear(message));
  return <div key={message} className="toast" role="status" style={{ '--toast-stands': `${TOAST_MS}ms` } as CSSProperties} {...push}>
    {message.endsWith('saved.') ? <CircleCheck size={17} /> : <Info size={17} />}<span>{message}</span>
  </div>;
}
