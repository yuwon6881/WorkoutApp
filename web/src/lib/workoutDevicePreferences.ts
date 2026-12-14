export type DevicePreferences = {
  sound: boolean;
  vibration: boolean;
  keepAwake: boolean;
  // Moves on once every set of an exercise is logged.
  autoAdvance: boolean;
  // Jumps to the linked partner after each superset set.
  supersetAdvance: boolean;
  // Offers a "Log set" card/action on the Android workout notification (and rear display).
  notificationSetLogging: boolean;
};

// A phone in the gym is the common case: feedback you can feel, a screen that stays on during the
// workout, and moving to the next exercise or superset partner once a set there is done. Each can
// be switched off per device. Notification set logging is opt-in so the notification bar keeps
// showing the workout timer and opens the app on tap unless explicitly enabled.
export const defaultDevicePreferences: DevicePreferences = {
  sound: true, vibration: true, keepAwake: true, autoAdvance: true, supersetAdvance: true,
  notificationSetLogging: false
};

export async function loadDevicePreferences(accountId: string): Promise<DevicePreferences> {
  try {
    const raw = localStorage.getItem(`workout.device-preferences.v1:${accountId}`);
    if (!raw) return defaultDevicePreferences;
    const value = JSON.parse(raw) as Partial<DevicePreferences>;
    // A switch missing from an older save keeps its default.
    return {
      sound: value.sound !== false,
      vibration: value.vibration !== false,
      keepAwake: value.keepAwake !== false,
      autoAdvance: value.autoAdvance !== false,
      supersetAdvance: value.supersetAdvance !== false,
      notificationSetLogging: value.notificationSetLogging === true
    };
  } catch { return defaultDevicePreferences; }
}

export async function saveDevicePreferences(accountId: string, value: DevicePreferences): Promise<void> {
  localStorage.setItem(`workout.device-preferences.v1:${accountId}`, JSON.stringify(value));
}
