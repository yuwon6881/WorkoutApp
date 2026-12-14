import { afterEach, expect, it, vi } from 'vitest';
import { defaultDevicePreferences, loadDevicePreferences, saveDevicePreferences } from './workoutDevicePreferences';

afterEach(() => vi.unstubAllGlobals());
it('reports persistence refusal so Settings can revert the visible switch', async () => {
  vi.stubGlobal('localStorage', { setItem: () => { throw new Error('Storage is unavailable'); } });
  await expect(saveDevicePreferences('account', defaultDevicePreferences)).rejects.toThrow('Storage is unavailable');
});

it('defaults notificationSetLogging to false on fresh and legacy saves, and preserves opt-in', async () => {
  expect(defaultDevicePreferences.notificationSetLogging).toBe(false);
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); }
  });
  store.set('workout.device-preferences.v1:legacy', JSON.stringify({ sound: true, vibration: false }));
  const legacy = await loadDevicePreferences('legacy');
  expect(legacy.notificationSetLogging).toBe(false);
  expect(legacy.vibration).toBe(false);

  await saveDevicePreferences('opted-in', { ...defaultDevicePreferences, notificationSetLogging: true });
  const optedIn = await loadDevicePreferences('opted-in');
  expect(optedIn.notificationSetLogging).toBe(true);
});
