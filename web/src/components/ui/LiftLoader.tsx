import type { CSSProperties } from 'react';
import './LiftLoader.css';

/// The app's one sign that it is waiting for the server: a bar that is loaded and lifted, over and over.
/// Beside words it is a dumbbell the size of an icon (`sm`); on its own it is a barbell on the floor (`md`,
/// `lg`). It takes the accent, or the colour of the button it stands in. Reduced motion keeps it still, and
/// the caller owns the status text. `pull` loads the bar by hand, from 0 to 1, as pulling the page down does.
export function LiftLoader({ size = 'md', pull, className = '' }: { size?: 'sm' | 'md' | 'lg'; pull?: number; className?: string }) {
  const held = pull !== undefined;
  return (
    <span className={`lift-loader lift-loader-${size} ${held ? 'is-held' : ''} ${className}`.trim()} aria-hidden="true" data-testid="lift-loader"
      style={held ? { '--lift-pull': Math.min(1, Math.max(0, pull)) } as CSSProperties : undefined}>
      {size === 'sm' ? <Dumbbell /> : <Barbell />}
    </span>
  );
}

const Dumbbell = () => <svg viewBox="0 0 26 18" focusable="false">
  <g className="lift-loader-rep">
    <path className="lift-loader-bar" d="M9 10.5h8" />
    <rect className="lift-loader-outer" x="1" y="5.75" width="4.2" height="9.5" rx="1.7" />
    <rect x="6" y="3.5" width="4.8" height="14" rx="1.9" />
    <rect x="15.2" y="3.5" width="4.8" height="14" rx="1.9" />
    <rect className="lift-loader-outer" x="20.8" y="5.75" width="4.2" height="9.5" rx="1.7" />
  </g>
</svg>;

/// Two halves that meet in the middle: each turns a little about it, which is the bar bending under its load.
const Barbell = () => <svg viewBox="0 0 48 27" focusable="false">
  <path className="lift-loader-floor" d="M3 25.5h42" />
  <g className="lift-loader-rep">
    <g className="lift-loader-half">
      <path className="lift-loader-bar" d="M2.4 15.5H24.3" />
      <rect className="lift-loader-outer lift-loader-plate" x="5" y="9.5" width="4" height="12" rx="1.5" />
      <rect className="lift-loader-plate" x="9.8" y="6" width="4.6" height="19" rx="1.8" />
    </g>
    <g className="lift-loader-half lift-loader-right">
      <path className="lift-loader-bar" d="M23.7 15.5h21.9" />
      <rect className="lift-loader-outer lift-loader-plate" x="39" y="9.5" width="4" height="12" rx="1.5" />
      <rect className="lift-loader-plate" x="33.6" y="6" width="4.6" height="19" rx="1.8" />
    </g>
  </g>
</svg>;
