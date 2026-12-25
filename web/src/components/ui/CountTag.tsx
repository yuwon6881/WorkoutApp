import type { ReactNode } from 'react';
import './CountTag.css';

/** A quiet count set beside the thing it counts. It is information, never a control. */
export function CountTag({ className = '', children }: { className?: string; children: ReactNode }) {
  return <span className={`count-tag ${className}`.trim()}>{children}</span>;
}
