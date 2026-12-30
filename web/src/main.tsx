import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import '@fontsource-variable/geist/wght.css';
import {applyTheme, initialTheme} from './lib/theme';
import {trackInputModality} from './lib/inputModality';
import {syncSkeletonShimmer} from './lib/skeletonShimmer';
import {installPointerCaptureGuard} from './lib/pointerCaptureGuard';
import {trackPresses} from './lib/openingPress';
import {installTapAfterGlide} from './lib/tapAfterGlide';
import './index.css';
import './layout.css';
import './skeletons.css';
import './overview-layout.css';
import './motion.css';
import './workout.css';
import './surfaces.css';
import './tones.css';
import { isNative } from './lib/platform';
// The first paint takes the theme outright; only a later change is cross-faded.
void applyTheme(initialTheme(), false);
// Styles that only the Android WebView needs (surfaces.css) key off this.
if (isNative()) document.documentElement.dataset.shell = 'android';
trackInputModality();
syncSkeletonShimmer();
installPointerCaptureGuard();
trackPresses();
// From the first moment: a scroll made before it listens would leave the press after it unanswered.
installTapAfterGlide();
// How controls answer a press is decoration, so it waits until the page is up rather than adding to
// what the first paint loads; controls work the same without it.
window.addEventListener('load', () => window.setTimeout(() => {
  void import('./lib/pressMotion').then(motion => motion.installPressMotion(), () => undefined);
}, 300), { once: true });
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><ErrorBoundary><App /></ErrorBoundary></React.StrictMode>);
