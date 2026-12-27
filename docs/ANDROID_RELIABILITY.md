# Android reliability and signed APK distribution

## Retained notification actions

`WorkoutRecoveryStore` stores the timer and each accepted notification action together in SQLite under `noBackupFilesDir`. Action JSON schema 2 carries a UUID, account/session ownership, original occurrence time, source generation and resulting generation; ambiguous ownership is refused. Invalid unreadable action JSON fails closed rather than being replaced by an empty list.

`readRestActions` is non-destructive. `importRestActions` compares the exact serialized recovery revision and, in one SQLite transaction, replaces recovery and removes only the selected action IDs. A stale revision changes neither record. JavaScript retries inside the same account serializer used by ordinary recovery writes. Pending conflicts and unavailable baselines retain actions and report a retry warning.

Projection starts from durable recovery, never from the native notification snapshot which already includes the changes. The action UUID becomes the existing outbox/server mutation identity; the original time and resulting generation travel through the existing rest endpoint. The visible timer and notification are synchronized only after the import commits. Replaced rests and finished workouts are explicitly superseded. Stopping the notification on an account switch preserves actions; deleting that account's workout recovery clears its actions atomically. There is no pending-action count eviction.

On startup, pending recovery's committed rest overrides the advisory local timer snapshot before native synchronization. A crash after import but before the display/localStorage write therefore restores the committed absolute deadline without applying the delta again.

## A workout left half way

Logged sets, the rest and the start time are in SQLite before anything shows them, so a crash, a swipe from Recents, a reboot or a forced stop loses none of them. What has to be put back is the notification, and with it the Super Island and the rear display:

- Android restarts a lost service by itself but may refuse it the foreground while the app is off screen. The service then ends quietly, keeps the rest alarm, and sets one exact alarm a second ahead, whose start is allowed. Refused again, it waits for the app.
- The rest alarm brings the notification back when it finds no service. `BootReceiver` does the same after a reboot or an update, for a workout that is not paused and was started less than six hours ago.
- The page says nothing to Android until it knows whether a workout is open (`openWorkoutKnown`), so opening the app never takes down the notification of the workout it is about to reopen.
- `WorkoutBackgroundSync` follows a workout for an hour after its last change. After that the screen coming on asks about it, at most every two minutes, so one finished on the watch or the web does not stay on the island.
- A workout started without a connection is not followed until the server has it: until then "no such workout" would clear the island and the rest alarm of the one being trained.

The watch does the same with `WorkoutReturn` and `QuietWorkoutCheck`.

Whether HyperOS restarts an app that was swiped away depends on its Autostart permission and battery setting. Without them the island returns when the app is opened or, where the alarm survives, when the rest ends.

Device check: start a workout and a rest; swipe the app away, then restart the phone, and see that the island and the rear display come back with the right time and the rest still chimes. Finish the workout on another device while the phone is locked and see that the island leaves within a glance or two. Start a workout in airplane mode, log a set, swipe the app away, reopen it and reconnect: one workout, with that set.

## Logging a set from the notification

Notification set logging is controlled per device by **Log set from notification** in Settings (off by default, so the ongoing notification and Super Island stay focused on the workout timer and tapping the notification opens the app). When turned on while the active logger is open, **Log set** is offered for the first unlogged rep set with valid values on the selected exercise: the Android notification shows the set values alongside a single-use action (including on the lock screen where the system shows the notification), and tapping the card logs the offered set while no rest is running (so buttonless surfaces like the Xiaomi rear display can log too). Independently of that switch, surfaces that render no action buttons or chronometer (the Xiaomi rear display shows title, text and the rest bar only) get the seconds left in the rest title and text, redrawn every second (a paused rest shows its m:ss there too, and on HyperOS the training title carries the elapsed minutes), and an expired rest redraws into the training state instead of freezing at a full bar. The action waits until rest ends and uses the logger's durable save before starting the next rest. Timed sets use the regular logger. Offers expire when the logger closes or the app process is lost. A tap that cannot reach the page promptly is ignored.

Device check:

1. Turn on **Log set from notification** in Settings, keep the workout logger open, and leave a set with reps ready. After rest, check the displayed exercise, set, load and reps in the notification, then on the lock screen.
2. Tap **Log set** with the phone locked and check that the shown set completes once and that its rest starts, if prescribed. Repeat with the phone offline, then check the logger and confirm sync after reconnecting. Verify that an old button cannot log a set after its inputs change, and that pausing, finishing, turning the switch off, or closing the logger removes the offer.

## Renderer and Back recovery

The activity handles renderer termination separately from network errors. It detaches and destroys the terminated WebView, then recreates a fresh Capacitor activity. Account cookies, IndexedDB, SQLite and queued operations are retained. The workout foreground service and deadline alarm are independent of the display. One automatic recreation is allowed per 60 seconds within the application process; another termination shows a native Retry screen. This is not recovery from Android force-stop or whole-process death.

Native Back consumes app-owned history and top sheets. At the document root it calls `App.minimizeApp()`, preserving the activity and workout. A new document establishes its own history boundary so authentication and notification entry cannot reopen obsolete WebView entries.

## Returning from sign-in

Android does not offer the target of a redirect to `shouldInterceptRequest`, so the redirect that ends a Fitness Account sign-in would load the website's page, whose scripts the APK does not hold, and the opening logo would stay up. `BundledPages` reopens such an app page as its own navigation, which the APK answers.

## Installed version

Settings end with an About card naming the web version and, in the Android app, the APK version and build. There is no in-app diagnostics disclosure or update check.

## APK update channels

The embedded channels are `device-test` for debug APKs and `release` for release APKs. Keep their existing signing keys unchanged. The application ID is `com.workoutapp.phone`.

Each channel uses a manual GitHub Release tag:

- `android-device-test`: device-test APK and `android-release.json`.
- `android-release`: release APK and `android-release.json`.

The installed app does not read this metadata; updates are installed from the release page by hand, and uninstalling is never an update path.

Manifest schema 1 fields are `schemaVersion`, `applicationId`, `channel`, `versionName`, `versionCode`, `apkUrl`, `apkSha256`, `signingCertificateSha256`, and `publishedAt`. CI adds `sourceCommit` and `sourceDirty` for traceability.

CI builds and tests signed release APKs alongside AABs. Set `ANDROID_RELEASE_SIGNING_CERT_SHA256` to the existing release certificate fingerprint; the existing device-test fingerprint remains `ANDROID_DEBUG_SIGNING_CERT_SHA256`. The generator verifies the actual APK certificate, package/version and embedded channel, then hashes that exact APK. A missing fingerprint fails the release artifact gate. CI uploads draft artifacts only; publication is a separate manual action after acceptance and explicit authorization.

## Verification and release acceptance

Run frontend typecheck, standards/docs checks, full tests/build, visual tests and responsive tests. Sync the tested web bundle to Capacitor, compare bundled asset hashes, then run Android lint, JVM tests, instrumented tests and APK signature/package inspection. The CI instrumentation matrix covers API 24, 33 and 36; actual renderer termination is available from API 29 and is skipped on API 24, whose stock WebView (Chrome 52) cannot run the es2022 bundle, so the root-Back test is skipped there too.

Record automated, emulator, physical-device, provider and Wear evidence separately. Browser native-bridge fixtures validate UI contracts, not Android providers. Local emulator APKs signed with a temporary/default debug key are test artifacts, not an in-place upgrade candidate for an installation using another key.

Physical acceptance remains required before publication:

- Record phone model, Android/OEM build, APK version/code and certificate SHA-256.
- Run 30 consecutive short rests with locked-screen actions, sound/vibration and permissions changed mid-session.
- Test process loss, reboot, force-stop/reopen and phone/Wear reconciliation. Delivery after force-stop is not required.
- Verify offline edits, airplane-mode cold launch, keyboard/insets, gesture and three-button Back separately.
- Upgrade in place using the same installed signing identity and confirm that pending work survives.

Google Play distribution, authentication redesign, widgets, Health Connect and new background sync services are outside this work.
