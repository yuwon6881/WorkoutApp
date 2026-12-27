import { useCallback, useEffect, useRef, useState } from 'react';
import { backStack } from '../lib/backStack';
import { guardLeaving } from '../lib/leaveGuard';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';

/// Keeps a full-page editor from being left by accident. Its own back button, Android's Back, the tabs
/// and closing the window all ask first while there is work to lose, and none of them asks otherwise.
export function useLeaveGuard({ unsaved, onBack, title, body }: {
  unsaved: boolean;
  onBack: () => void;
  title: string;
  /** What leaving would lose. */
  body: string;
}) {
  // What to do once leaving is settled; set while the question is open.
  const [going, setGoing] = useState<{ go: () => void } | null>(null);
  const latest = useRef({ unsaved, onBack });
  latest.current = { unsaved, onBack };

  const request = useCallback((go: () => void) => {
    if (latest.current.unsaved) setGoing({ go });
    else go();
  }, []);
  const leave = useCallback(() => request(() => latest.current.onBack()), [request]);

  useEffect(() => guardLeaving(request), [request]);
  // The page takes a step of its own in the history, so Back returns to the list it was opened from.
  useEffect(() => backStack()?.openOverlay(leave), [leave]);
  useEffect(() => {
    if (!unsaved) return undefined;
    const protect = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [unsaved]);

  const question = going && <Modal title={title} onClose={() => setGoing(null)}>
    <div className="modal-body"><p>{body}</p></div>
    <div className="modal-actions">
      <Button variant="tertiary" onClick={() => setGoing(null)}>Keep editing</Button>
      <Button variant="destructive" onClick={() => { setGoing(null); going.go(); }}>Leave and discard</Button>
    </div>
  </Modal>;
  return { leave, question };
}
