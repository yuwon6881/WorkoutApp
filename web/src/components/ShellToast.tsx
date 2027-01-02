import { CircleCheck, Info } from 'lucide-react';
import { useToastPush } from './ui/useToastPush';

/// The shell's short-lived message, under the top bar on phones and tablets and at the foot of a wide
/// window. A confirmation ("… saved.") reads as done; anything else (a blocked action, a notice) as
/// information. A tap or a push up clears it early, since it lies over the page's title meanwhile.
export function ShellToast({ message, onClear }: { message: string; onClear: (message: string) => void }) {
  const push = useToastPush(() => onClear(message));
  return <div className="toast" role="status" {...push}>
    {message.endsWith('saved.') ? <CircleCheck size={17} /> : <Info size={17} />}<span>{message}</span>
  </div>;
}
