import { useState } from 'react';
import { AppLoading } from './AppLoading';
import { AppSplash } from './AppSplash';
import { LiftLoader } from './ui/LiftLoader';
import { bootSplashAge } from '../lib/bootSplash';
import { deviceWasSignedIn } from '../lib/signedInDevice';

/// What the app draws while the session check is out: the Overview skeleton for a device that was
/// signed in when it last loaded, the neutral mark for any other (lib/signedInDevice.ts).
export function AppFirstFrame({ onWorkout }: { onWorkout?: () => void }) {
  // Read before the first render replaces the boot shell's copy.
  const [age] = useState(bootSplashAge);
  return deviceWasSignedIn() ? <AppLoading onWorkout={onWorkout} /> : <AppSplash age={age} loader={<LiftLoader size="sm" />} />;
}
