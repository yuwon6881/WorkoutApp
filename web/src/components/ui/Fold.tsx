import { useEffect, useState, type ReactNode } from 'react';
import { motionTiming } from './Motion';
import './Fold.css';

/// What a row opens under itself: it unrolls, and rolls up again before it is taken off the page. Meant
/// for something short, since everything below it moves along. Closed, it cannot be reached or read.
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) setDrawn(true);

  useEffect(() => {
    if (open || !drawn) return;
    const gone = window.setTimeout(() => setDrawn(false), motionTiming('--motion-panel', 300).duration);
    return () => window.clearTimeout(gone);
  }, [open, drawn]);

  return drawn ? <div className="fold" data-open={open || undefined} inert={!open}>{children}</div> : null;
}
