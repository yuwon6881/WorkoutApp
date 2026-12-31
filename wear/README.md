# Wear OS Companion

The standalone Wear OS companion (`wear/`) provides on-wrist logging and rest timer alerts for an active strength training session started from WorkoutApp or, for the active plan's next workout, from the watch.

## Core capabilities

- **Active workout pairing & discovery**: Discovers the active workout started on phone or web via a short 5-minute approval code. An empty workout shows **Add on phone** until it has a set.
- **Start the next workout**: With nothing open, the watch names the active plan's next workout and starts it (`WorkoutStarter.kt`, `POST /api/watch/workouts/start`). Only that workout can be started; the server refuses a plan that changed since the watch read it, a retry after a lost answer never starts a second one, and a workout already open elsewhere is joined instead.
- **Manual strength logging**: Interactive entry and crown-adjusted editing of reps, load (typed on a keypad or stepped; kg/lb, total or per-side, weighted/assisted/bodyweight, warm-ups, empty-load carry-forward), RIR (respecting the account RIR toggle), and timed holds (countdown or count-up) with undo of the last logged set.
- **Rest timer & ongoing activity**: Tracks prescribed rest intervals (−30/+30 s and skip, synced two-way with the phone), presents an active ongoing activity chip on the watch face, and buzzes once (two pulses, as an alarm, so silent mode and battery saver do not mute it) when rest completes.
- **Offline queue & conflict safeguards**: Queues watch edits in local SQLite for ordered replay. Revision-only server bumps rebase cleanly; edits that were already made on the phone, or that only clash with a suggested load, settle on their own. Only the same set logged with different values, or external edits during session finish, are held for user review.
- **Live sync**: See [Live sync with the phone](#live-sync-with-the-phone).

## Installing on a Wear OS watch (APK sideloading, no Play Store)

The Wear OS app is standalone (`com.google.android.wearable.standalone = true`, `minSdk = 30` / Wear OS 3+) and targets the production API by default (`https://workout-api-i47taxhzba-as.a.run.app`). Release APKs are R8-minified for smooth Compose performance and small transfer size.

Always install with a **consistent signing key** so future updates upgrade in-place (`adb install -r`) without uninstalling or losing your watch pairing.

### Option 1 — Download directly from GitHub (same flow as the Android phone app)

Every push to `master` that touches `wear/` runs the **Wear OS** GitHub Actions workflow, signs the APK with the repo's stable certificate (`ANDROID_DEBUG_KEYSTORE_BASE64`, verified against `ANDROID_DEBUG_SIGNING_CERT_SHA256`), generates `wear-release.json`, and uploads two downloadable artifacts:

- **`workout-wear-release-apk`** *(recommended)* — compact (~2.7 MB), R8-minified signed `workout-wear-release.apk` + `wear-release.json` + SHA-256 checksum.
- **`workout-wear-debug-device-test`** — debug APK + `wear-release.json` (matching `workout-android-debug-device-test`).

For a **1-tap direct `.apk` link** on the GitHub Releases page (no `.zip` extraction needed on your phone), run the **Wear OS** workflow manually (`Actions → Wear OS → Run workflow`) with **Publish signed Wear APK directly to the `wear-release` GitHub Release** checked, then download `workout-wear-release.apk` from `Releases → WorkoutApp Wear OS (APK)`.

Once downloaded to your Android phone:
1. On your watch, turn on **Settings → Developer options → Wireless debugging**.
2. On your phone, open **Wear Installer 2** or **Bugjaeger**, pick `workout-wear-release.apk`, and push it to the watch.

### Option 2 — One-command wireless install from Windows PC

1. On your watch, enable Developer options: **Settings → System → About → Versions** and tap **Build number** 7 times.
2. Open **Settings → Developer options → Wireless debugging**, turn it on, and ensure your watch and PC are on the same Wi-Fi network.
3. First time only, tap **Pair new device** on the watch to see the pairing IP:port and 6-digit code, plus note the main Wireless debugging IP:port:

```powershell
.\wear\scripts\install-on-watch.cmd -PairAddress 192.168.1.42:41235 -PairCode 123456 -Address 192.168.1.42:37891
```

4. On later updates (already paired with your PC):

```powershell
.\wear\scripts\install-on-watch.cmd -Address 192.168.1.42:37891
```

If `ANDROID_KEYSTORE_PATH` and `wear/keystore.properties` are not set, the script automatically generates and reuses a persistent local signing key at `%USERPROFILE%\.android\workout-wear-sideload.jks` so every update installs in-place.

### Option 3 — Build locally and push from your phone

1. Build a signed sideloadable APK locally:
   ```powershell
   .\wear\scripts\install-on-watch.cmd -BuildOnly
   ```
   (This writes `wear/dist/workout-wear-release.apk` and verifies its signature.)
2. Copy `workout-wear-release.apk` to your Android phone.
3. On the watch, turn on **Developer options → Wireless debugging**.
4. On your phone, open **Wear Installer 2** or **Bugjaeger**, select `workout-wear-release.apk`, and push it to the watch.

### Option 4 — Custom signing key (optional)

Set `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD` (same variables as the phone APK), or create a gitignored `wear/keystore.properties`:

```properties
storeFile=C:/path/to/your-keystore.jks
storePassword=...
keyAlias=...
keyPassword=...
```

## Manual-logging use case and foreground service review

WorkoutApp on Wear OS is strictly an **interactive manual workout logger** and rest interval timer:
- The user taps or rotates the crown to record completed sets, weights, and reps.
- The app does **not** read continuous biosensors (optical PPG heart rate, skin temperature, SpO2) or stream raw sensor telemetry via Android Health Services.
- Between sets, the app times rest periods and triggers a haptic buzz so the lifter knows when to begin their next set.

Android's foreground-service guide lists long-running fitness uses, including exercise trackers, under the `health` type. That type also has prerequisites: declare `HIGH_SAMPLING_RATE_SENSORS`, or request and receive one of the listed runtime permissions (`BODY_SENSORS` on API 35 and lower, or an eligible health/activity permission). Body-sensor and sensor-reading permissions have additional background restrictions. The current manual logger does not read sensors or activity-recognition data, so adding an unrelated permission solely to satisfy a type prerequisite would misrepresent the feature.

The manifest currently declares `specialUse` with the subtype `Active strength workout logging and rest timer`. Android describes this type for valid foreground-service uses not covered by the other types and says the declared subtype is reviewed in Play Console. Since the `health` description also names fitness trackers, neither Android's documentation nor this source inspection guarantees that Play will accept `specialUse` for this manual-logging use case. Before release, review the actual ongoing activity and alert behavior against current Android and Play requirements, and submit an accurate declaration. Do not claim approval until Play has reviewed it. See [Android foreground service types](https://developer.android.com/develop/background-work/services/fgs/service-types).

For that review, demonstrate the manual workflow: start or discover an active workout, log a set, show the watch-face ongoing activity, and receive a rest-completion alert. The service does not stream sensor data; the watch's workout snapshot and queued edits remain local-first and sync through the existing account-scoped API outbox.

## Live sync with the phone

The watch and the phone each talk to the API, so neither needs the other nearby. Both must be online.

- An edit on the watch is sent at once by `SyncDispatcher`; WorkManager sends it later if the app closed or the connection dropped. That work is queued before the send starts, 30 s out, so an app closed in the middle of it loses nothing. Edits made while one is being sent share the next send. While the server is refusing, a new edit is still tried once and leaves that waiting work on its own backoff; the screen and the service, which send the queue before they read, wait 2, 4, 8 and then 15 s (`SendPace`). Taking a logged set back is kept apart from later changes to its values, so it is always sent or reviewed.
- With the screen on, the watch keeps one request waiting for the next change (see below) and reads everything when the answer names a settings tag other than the one last read (unit, rest length, RIR tracking, gym, exercises, loads), even when it also returns a workout edit. A server that sends no tag is read in full after 30 quiet seconds. An unchanged workout answers `304`. A full read never holds up a set logged meanwhile, and one overtaken by it is read again (`SyncGate`). Failures are retried after 1, 4 and then every 10 s; a wait that keeps failing while reads succeed is retried after 2, 10 and then every 30 s. Repeated fast, unchanged replies also back off.
- With the screen off, `WorkoutOngoingService` keeps the same request waiting, 15 s at a time, and times one to end 2 s before a rest does. The screen hands the waiting over the moment it dims. It asks on a timer instead while the workout is paused (30 s), after two failures in a row (30 s) and after 10 minutes with no change (60 s); the next change brings the waiting back.
- The phone's page keeps a request waiting at `GET /api/workouts/active/version` while the workout is on screen; the changed workout comes with the answer (`web/src/lib/liveWorkoutSync.ts`). After 10 minutes with no touch, edit or change, or after repeated unheld answers, it asks every 15 s; after an hour without activity it asks every 60 s. A hidden page never asks: behind the lock screen the Android app's own follow (`WorkoutBackgroundSync.java`) keeps the notification in sync. It holds for up to 15 s, polls every 60 s when quiet or when idle replies keep returning unheld, and stops after an hour without activity. During a known running rest, it stays on the fast path and checks every 5 s if replies keep returning unheld. Reopening the app checks immediately.
- A workout that changed its plan (a swap, a set added or removed, a note, a rest, a pairing) is finished without a question here. The phone asks whether later workouts should take the changes the next time it is opened.
- Edits made on both at once are merged. The lifter is asked only when the same set was logged with different values, the exercise list changed on one side while the other had edits waiting, or the workout was finished over a change made elsewhere. A set logged on the watch for an exercise the phone has since swapped is not saved; a notice gives its values.

## One clock for the rest

While a workout is open the watch keeps one request waiting at `GET /api/watch/active/version`: the API answers the moment another device saves a change, or after 15 seconds, with the changed workout in the same reply, which the watch shows at once without a second request. A watch is only ever sent the open workout: one that was finished or discarded is reported as gone, without its details. The screen does the waiting while it is on and `WorkoutOngoingService` while it is off; a paused, quiet (10 minutes untouched) or unreachable workout is asked about on a timer instead. One lost request is retried after a second; from the second on each screen carries one muted offline sign (a small mark beside the set's target, a line elsewhere), and sets are kept on the watch and sent by themselves. An answer that is not WorkoutApp's own, such as the host's page for a service that is down or a network's sign-in page, counts as a lost request (`ServerAnswer.kt`), as does a bare 401, 403, 404 or 429, since WorkoutApp always says why: only its own 404 can end a workout or a pairing.

The rest page's draining face (`CountdownFace.kt`) and the pairing countdown (`CountdownProgress.kt`) are drawn here, not with the Material indicators: those restart their own animation on every new value and stood still when fed a moving count. The fill is drawn against the most the rest has had left, the same on the server, the phone and the watch, so a −30 and a +30 cancel out. An ordinary second is drawn once and only a moved deadline (−30 or +30) glides, so a rest does not keep the watch drawing.

A rest is stored as a deadline in server time, while the watch and the phone each count on their own clock. Every API answer carries `X-Workout-Time` (when the request arrived and when its answer left, in milliseconds), and each device keeps its best measurement of how far its clock is off. Deadlines are converted when read and edits when sent, and both displays change on the deadline's own second. A server without the header leaves both devices on their own clocks.

A rest that reaches the server after the workout was paused is held at its full remaining time and runs on when the workout resumes. A pause or a resume gives the rest a new name, so a skip or −30/+30 queued behind one on the watch is renamed before it is sent; a skip aimed at a rest that has since been replaced leaves the new one running.

## Staying on screen

While a workout is open the app stays in front after the screen times out, so it is there again on waking:
- With always-on display on, `AmbientScreen` shows the time, the exercise and when the rest ends, redrawn about once a minute. The normal screen stays underneath, so a half-entered set is kept.
- Wear OS moves an app without an ongoing activity behind the watch face about a minute after the screen dims. The ongoing activity is a notification, so it needs the notification permission: the watch asks once when a workout opens, and Overview keeps an **Allow notifications** button until it is granted. Granting it during a workout puts the chip up at once.
- A watch can wake with the app in view but not resumed until the crown is pressed. Whatever belongs to a visible page (the rest, hold and workout seconds, the pairing code, the wait for the phone's changes) therefore runs from the moment the app is on screen (`ON_SCREEN` in `WearWorkoutApp.kt`), and stops when the screen dims or goes off. `LiveClockTest.kt` checks each case.
- Pressing the crown still leaves the app. The watch-face chip returns to it.

## Rest wake lock lifecycle

Wear OS suspends the CPU when the screen dims or turns off. To ensure the end-of-rest vibration fires promptly:
- `WorkoutOngoingService` holds a bounded `PARTIAL_WAKE_LOCK` through the last pending alert (`deadline - now + 10s grace`), and until "Rest complete" is taken off the chip 15 s after a rest.
- It also holds it for 2 minutes after the workout last changed, so a set logged or a rest started on the phone reaches a watch whose screen is off. After 2 quiet minutes the watch may sleep, and the service sends nothing of its own until the next change. It then wakes for a moment to ask WorkoutApp what changed (`QuietWorkoutCheck`, an alarm rather than a longer lock): once a minute, or 10 s sooner than the shortest rest an open set can start, down to every 20 s. A rest of 30 seconds or more started on the phone is therefore found before it ends. A shorter one can end before the next look. After an hour without a change it stops asking until the app is next on screen.
- It is released when the workout is paused or finished, or the service is destroyed, and replaced whenever a rest changes. Delivering a timer alert does not start a new two-minute wake window.
- This uses more battery than holding it for rests alone. How much has not been measured.
- Alert claims are guarded by generation IDs (`store.claimRestAlert(generation)`), ensuring exactly-once vibration per rest period. An alert found more than a minute late, such as after the watch restarted mid-rest, is settled without a buzz.

## Vibration

- The end of a rest and of a timed hold pulse twice as an alarm (`AlertVibration.kt`), once for each.
- Touch button presses use the watch's own haptics. A value editor's crown plays what the overview list plays (`RotaryFeedback.kt`): one list tick for each crown event that moved the value, at most every 30 ms, and one end bump when a turn meets either end (`ValueControls.kt`). That is the platform's scroll feedback (`ScrollFeedbackProviderCompat`) on Android 15 (Wear OS 5.1) and later, and before that the effects Wear Compose picks per watch family (the Wear SDK's own, Galaxy Watch, Wear OS 4 and 3.5; checked in `RotaryFeedbackTest.kt`), never the generic clock tick. Crown feedback never also plays a touch tick, checked with real crown events in `CrownCheck.kt`.
- The rest page's fill glides only for a change the lifter made (±30 s, a new or skipped rest); waking the watch re-places the same deadline a fraction of a second off and is drawn in place (`CountdownProgress.kt`). The weight keypad (`LoadKeypad.kt`) takes crown turns silently so the page behind it does not scroll.
- The notification never vibrates.

## Physical-watch power and timing check

Robolectric tests verify service replacement, cancellation, pause, finish, destruction, stale-generation handling, and one vibration for a claimed generation. They do not measure battery use or alert timing on a watch. When a physical Wear OS watch is available, run a reproducible 20-set workout with the screen off during rests and record:

- Watch model, Wear OS version, app build, battery percentage before and after, and workout duration.
- Each rest duration, wake-lock acquire/release timestamps, scheduled deadline, and observed vibration time.
- Alert lateness relative to the deadline, plus screen-on versus screen-off conditions and any interrupted rests.

Repeat the same procedure after any change to the service, wake-lock bound, or alert mechanism. No physical-watch measurement has been recorded for this build.

## Verification

The `Wear OS` workflow (`.github/workflows/wear.yml`) runs on every push that touches `wear/`:

- `gradle -p wear :app:testDebugUnitTest :app:assembleDebug` runs the unit and Robolectric tests, including `WearScreenshotTest`, which renders every screen state on small round, large round and square watches (plus large and bold text) into `wear/app/build/wear-shots` and fails a screen that draws nothing. A local run renders the small round watch only; add `-PallWatches` for the full set CI renders. The renders and test reports are uploaded as `wear-unit-reports`.
- A Wear OS emulator (API 34) per face shape installs the debug APK with `scripts/emulator-smoke.sh`, launches it at normal and large text sizes, fails on an app crash, and uploads the screenshots as `wear-emulator-<profile>`.
