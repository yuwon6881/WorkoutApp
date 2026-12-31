# Workout

During a workout, swipe between exercises or select one from the top strip. Each set has editable weight, reps, RIR, and a completion tick; add or remove sets from the same screen. Each set's target column shows the same set from the last finished session (reps and recorded RIR), falling back to the plan's target. Tick a set to log it; a rest timer runs along the bottom while resting, and Finish appears once every working set is logged (it is always in the options menu, beside the workout details). Reps and RIR share one input with a small corner RIR badge. Tapping it opens a numeric keypad with RIR choices above the keys; Done saves both values together, keeping more room for targets on phones. Exercise notes expand to show their full text, and available demo links remain accessible. Pausing keeps the workout visible with its controls locked until Resume. Minimized workouts show a prominent card with live elapsed time, remaining rest, and working-set progress. Targets and workout details use structured cards, including the frozen bodyweight and Nutrition context where available. Swaps use the exercise library and are available before completing any sets for that exercise. Automatic rest runs after working sets (including myo-reps and the final set) and after the last warm-up; intermediate warm-ups and immediate superset handoffs skip rest.

A workout tracker with an account-backed database that personal AI agents can read and add programs to. One repository
holds the React PWA (`web/`) and the ASP.NET Core API (`api/`), following the same layout as the
sibling NutritionApp.

| Directory | What it is |
| --- | --- |
| `web/` | React 19 + Vite + TypeScript PWA, deployed to Vercel |
| `api/` | ASP.NET Core 10 minimal API on PostgreSQL (Neon), deployed to Cloud Run |
| `tests/` | xUnit tests for the API |
| `wear/` | Kotlin + Compose standalone Wear OS companion |
| `deploy/` | Deployment, seeding, and recovery notes |

Overview totals cover completed workouts in the Monday–Sunday week displayed by the calendar. Changing weeks updates workouts, logged working sets (including timed sets, excluding warm-ups), and training minutes excluding pauses. Loading or unavailable metrics stay unknown. The way back to this week stands before the week arrows once another week shows, without moving them. Active-plan days use neutral surfaces, teal completion markers, and a small Next label. The sidebar and mobile navigation workout action open a read-only preview of the next workout’s exercises, prescriptions, and notes; Start creates the session. An existing workout resumes immediately.

Program days use neutral day badges and separated exercise-name previews without decorative glows. In the day editor, muscle badges sit beneath the library link at the leading edge. Every set type keeps the same column width; numeric targets keep matching sizes for reps and seconds in Exact and Range modes, chosen once per exercise in a separate toolbar. Notes and prescriptions use the app’s neutral surfaces and keyboard focus outlines.

## Run it locally

Requires Node 24 and .NET 10. Building the watch app also requires JDK 17 and Android SDK 36.

```powershell
cd api;  dotnet run                       # http://localhost:5183 with a local SQLite file
cd web;  npm ci;  npm run dev             # http://localhost:5182, proxying /api to the API
cd wear; .\gradlew.bat :app:assembleDebug # Wear OS debug APK
```

In development the API falls back to SQLite when no connection string is configured, so nothing
external is needed to work on the app. Point `WORKOUT_API` at another origin to proxy elsewhere.

## Android phone builds

From `web/`, run `npm.cmd run android:sync`, then from `web/android/` run `.\gradlew.bat lintDebug testDebugUnitTest assembleDebug` with JDK 21 and Android SDK 36. Settings shows both the web version and the installed Android version/build. Native changes require a newer APK signed with the same key; install it in place to preserve saved work. Local builds use version 1.0.1/build 2. CI uses `1000 + GITHUB_RUN_NUMBER`; release tooling may override `ANDROID_VERSION_CODE` with a code greater than the last distributed build. Preserve the workflow counter or supply a higher code if replacing it.

Recovery writes reject failed SQLite inserts. A future running rest is rearmed after reboot, package update, or an exact-alarm permission grant. A finished rest posts a silent heads-up on the native rest channel, and the app plays the chime itself as a navigation-style cue: at media volume, briefly ducking music, heard with the ringer on vibrate or silent, and held back only by the device Sound switch or Do Not Disturb (unless the rest channel may bypass it). The chime and vibration need no notification permission, so they still play when rest notifications are off; the page never plays its own chime on Android, so a WebView that keeps web audio silent cannot stand the native one down. Settings reports a blocked channel or Do Not Disturb and links to the channel's Android settings. The bundled offline recovery view remains read-only; Retry explicitly reloads the failed WebView. The main bundled app can open a prepared workout offline from a cold start. Physical-device rest alert delivery is not certified by these checks.

Google Health consent opens Settings in the system browser. Sign in there with the same FitnessAccount account, connect Google Health there, then return to the app. The browser uses its own session; no native cookie is transferred. The app refreshes connection status on return. Session/bootstrap reads precede optional launch reads; Google Health status returns independently of queued uploads. Status requests have a 15-second deadline including queueing and retry waits, with at most two automatic recovery attempts for temporary availability failures. Upload passes cancel in-progress provider calls when their budget expires, preserving leases and ambiguous outcomes for safe recovery. The existing scale-to-zero configuration and daily maintenance sweep remain sufficient; no new scheduled wake-up is required.

## Test Wear OS without a physical watch

Use a Wear OS virtual device, not a phone AVD: in Android Studio Device Manager, create and start
a **Wear OS Small Round, API 36** device. The same Wear APK and watch screens run in this AVD.

Start the API and web app in separate terminals using the local-development commands above. Then,
from `wear/`, install and launch the emulator build:

```powershell
.\scripts\install-on-emulator.ps1
```

The script points the debug APK to `http://10.0.2.2:5183`, which reaches the API on the development
host from the emulator. Debug builds allow HTTP only when this local origin is selected; release
builds keep cleartext traffic disabled. If more than one emulator is running, pass its ADB serial:

```powershell
.\scripts\install-on-emulator.ps1 -Serial emulator-5556
```

Sign in to the local web app, approve the code under **Settings → Wear OS**, and start a workout
from the web app or, when a plan is active, from the watch. A paired watch checks for a workout when it opens or resumes, and checks again
every 15 seconds while its no-workout screen is open. The Android app (`web/android/`, Capacitor) starts
workouts through the same account-backed workout API; the watch reads the server's active workout regardless of
which client started it. The virtual device uses the same app behavior and layout, while physical
vibration strength, battery use, and manufacturer-specific screen behavior still require a watch.
Android foreground-service classification also needs release review; Play approval and physical-watch
power/timing measurements are not claimed. See `wear/README.md` for the documented manual-logging
use case, permission prerequisites, and reproducible 20-set measurement protocol.

## UI text and type

Visible interface text uses the shared typography scale in `web/src/index.css`: 16px body and
form text, 14px navigation, metadata, badges, and secondary text, 20px section headings, and
28–32px page titles. Keep labels factual and concise, remove repeated slogans, and keep warnings,
targets, provenance, and server or permission consequences visible. Use a keyboard-accessible
`details` disclosure for diagnostics or supporting instructions that do not help the current
decision. Passive status rows are regular content; only rows with an available action use buttons.

## What it does

- Central identity via Fitness Account OIDC (`openid`, `profile`), capped at two accounts,
  with hashed local sessions in a 30-day `HttpOnly`, `Secure`, `SameSite=Lax` cookie (`workout-session`),
  origin and custom header CSRF checks, and rate limits. No user credentials or passwords are stored in WorkoutApp.
- Workouts and programs built by hand, or created by your own AI agent from a training document (PDF, spreadsheet, image or text)
  and corrected in the program editor. See [Creating a program from a document](#creating-a-program-from-a-document).
- Set logging with weight, reps, and RPE; the next session is prefilled but never pre-logged. Durably saved workout state survives ordinary app termination and explicit Android Force stop (backed by native SQLite in `noBackupFilesDir` on Android and account-scoped IndexedDB on web/PWA); reopening reconstructs the correct session and remaining rest. In the Android app, an active workout runs a `specialUse` foreground service with one ongoing notification: elapsed time, the rest countdown, or the paused state, with generic lock-screen text and a Return-to-workout action, promoted to a Live Update on Android 16 where allowed. The rest-complete chime plays once per rest on each device, whichever of the app and the deadline alarm claims it first. Settings show notification and precise-timing access and offer a test alert; scheduling an alert is never reported as proof that it arrives.
- A standalone Wear OS companion joins an active workout after short-code approval in WorkoutApp settings. Its device session reads only the live workout and changes only logged values (reps, load, RIR, done); restructuring and discarding workouts stay on the phone. With nothing open it names the next workout of the active plan and can start it. It logs reps, load, and RIR with undo of its last logged set; manages rest, pause/resume, and confirmed finish; and queues watch changes locally for ordered, revision-aware replay after network gaps. A rest started, extended, or skipped on either device is shared through the server and taken over by the other the next time it syncs or opens the workout; each device alerts on its own (watch vibration, phone chime), and a rest that changed on the other device is held for review rather than overwritten. Revision-only server bumps rebase cleanly; same-set and finish conflicts remain available for review; edits WorkoutApp refuses, or that target a workout already finished or discarded on the phone, are released with a notice instead of retrying forever. An ongoing activity returns to the workout from the watch face, and rest completion vibrates once via a bounded rest wake lock, marked as a notification vibration so Android does not drop it while the watch screen is off. Pairing codes expire after five minutes; the revocable device link renews while in use and expires after a year idle. Pairing secrets are encrypted with Android Keystore; the server remains authoritative for workout state.
- The catalog consolidates ten reviewed synonym pairs. Prior spellings remain aliases. Additive reseeding transfers those aliases and keeps legacy exercise ids, saved plans, load rules, and history intact; library listings show the canonical movement when both identities exist. Legacy histories remain attached to their original ids rather than being merged automatically. See `PROGRESSION_AUDIT.md` for the audited formulas, scenarios, and duplicate pairs.
- Progression uses each completed working set's history, prescribed reps and effort, and the exercise's load increment. Reps build at the same load; reaching the range ceiling at suitable effort earns the next available weight with an estimated rep goal. An exact target one rep above the last result is a normal progression attempt, not an automatic failed session.
  - Bodyweight loading is catalog-owned: pull-ups, chin-ups, dips and their weighted/assisted variants use a frozen Nutrition reference (same-day scale weight, otherwise a trend dated within seven days, otherwise a scale reading within seven days). Total resistance is bodyweight plus added load or minus assistance. Plain movements keep the usual rep progression and move its target by the whole reps a weight change is worth at the set's effort (a change worth less than one rep, such as daily trend drift, leaves the target alone; larger changes round toward the easier target); weighted/assisted suggestions adjust the entered load to the current reference, round to actual equipment increments or available weights (less added load or more assistance where possible), and keep entered and total resistance consistent. Different total loads do not accumulate a hard-exposure streak. These are starting estimates, not guarantees of effort. Without a usable reference (or when the last session froze none), system-load suggestions, strength records and system volume stay unavailable: reps still progress by the usual rules, the added or assistance weight is repeated as last entered, and the top of the range says to add weight (or take assistance away) rather than estimating a step. Historical bodyweight is never filled in from later weigh-ins.
  - Planks, crunches and other loadless core/mobility movements use reps or time without bodyweight-derived strength or kilogram volume. Rep-only movements can earn rep records; timed movements keep seconds, earn longest-hold records instead of rep records, and stay outside progression, though a loaded hold or carry starts each set from the weight it last held (within four weeks). Push-ups and other movements that support only part of the body retain bodyweight as context and use rep progression without an invented full-body load or strength estimate. Explicitly weighted crunches still track their external load. Catalog changes apply to new workouts after seeding; completed workouts keep their stored load model and reference.
  - An initial hard exposure retains achieved reps (clamped to the prescribed range) to match intended effort rather than dropping to the prescription minimum.
  - A calorie deficit slows progressive overload but never stops it, since strength can keep rising in a deficit while a lower training intensity costs muscle. Conservative and preservation progression both need 2 qualified exposures at the top of the range before the load increases. Preservation (a steep cut) also repeats each new in-range rep once at the target effort before asking for the next, at the same load and prescription, unless the set was at least one rep easier than its target, which earns the rep at once; sets with no recorded effort or no stated target progress on two repeated results. Changed prescriptions or loads break evidence continuity. These are product heuristics, not scientifically mandated thresholds. Gain goals remain on standard progression; a goal label alone does not establish a calorie surplus.
  - Evidence rules on top of double progression: (1) a weekly RIR taper of up to two reps (for example 3 → 2 → 1) keeps the prior set as valid evidence when it met the new target, while larger or unmet target changes still reselect the load; (2) history is limited to exposures of the same rep range and target within 14 days when another day trains the same exercise differently, and planned deloads (target three or more reps easier) are ignored; (3) time away is measured across every working-set ordinal of the movement, so reintroducing a later set does not invent a layoff; after 22–27 days away the last load and reps repeat, after 28 days the load is about 10% lighter and after 56 days about 20% lighter; (4) in normal mode a set at least two reps easier than both the new and its own target takes a capped larger step (at most 10% or two equipment steps) or up to three extra in-range reps; "5+" RIR is a lower bound, so the cap still applies; (5) four sessions at one load with no rep gain at or beyond target effort reset the load about 5% in normal mode, while during a calorie deficit the load holds and the set aims for one more rep; (6) RIR-only sets contribute to the strength trend when their RIR is 0–4. (7) each set is compared with the same working set in earlier sessions, and a dip after an earlier set of the same exercise went at least one rep past its target effort (or, without a target, at least one rep closer to failure than the comparable session) is carried-over fatigue: the load holds and the set aims for the reps it managed when it last started fresh, the dip never counts toward a hard-exposure streak or a stall, and a dip that persists beyond two sessions running is treated as real. (8) later straight sets are done on top of the earlier ones' fatigue, so what they manage counts for the earlier set too: a set logged too hard is not cut when a later one at the same load, or slightly lighter, had more left; reps that only later sets vouch for may be asked for at once, while a heavier load waits for the set's own result; and a heavier later set of the same prescription at its target effort raises the earlier one toward it by at most 15% in a session. A later set that outdid the one before it keeps its lead: one ramped up to a heavier load follows its own history, and one ahead only in reps repeats them there until the earlier set catches up. (9) sessions run together toward a deload only when their load could not give the minimum reps at the target effort; running one rep closer to failure is answered with fewer reps at the same load.
  - On an active loss goal the tier follows the qualified observed rate (at least three weigh-ins over 14+ days) when there is one, otherwise the goal's target rate: below 0.75% per week selects conservative, 0.75% or more preservation, and a qualified trend that shows no loss selects standard progression because there is no deficit to protect. A confirmed loss goal with neither a qualified rate nor a target selects conservative.
  - A confirmed maintenance, gain, or finished-phase Nutrition context whose qualified observed loss (at least three weigh-ins over 14+ days) is 0.5% per week or more selects conservative progression, because the goal does not explain the deficit. It never selects preservation. Gain goals otherwise stay on standard progression.
  - Active workouts display an accessible progression summary with the stored mode, recorded Nutrition goal when fresh at workout start, and its reason. It uses the frozen session context and stored suggestions; stale or unconfirmed Nutrition data is identified rather than re-evaluated from current data.
  - Workout start and Ask AI reuse successfully refreshed Nutrition context for six hours while the connection grant is active, without a token exchange or peer request. `Integrations:NutritionContextFreshHours` configures this window (0 disables it; clamped to 0–168 hours). Older or missing context triggers the existing two-second live read and seven-day cache fallback; when Nutrition answers that the connection is no longer valid (403) or there is no confirmed goal (409), the cached context stops informing progression at once rather than serving as an outage fallback. Opening Settings checks connection status; Connected apps → Refresh always requests live context with an eight-second bound. Nutrition goal changes may take up to the freshness window to appear unless manually refreshed; progression mode rules are unchanged.
  - Changed rep/RIR prescriptions reselect a suitable load. Missing target RIR does not silently become RIR 2, and recorded 5+ RIR remains useful effort evidence. Without recorded effort, repeated top-range results are required before a cautious increase.
  - A large minimum weight step may temporarily suggest fewer reps only after the top of a range is earned: at least 60% of the lower bound and never below six reps. The saved transition rebuilds toward the original range without overwriting the prescription or treating fewer reps alone as failure. Impractical jumps stay at the current weight. A modest step may aim one rep above its estimate while staying inside the prescription.
  - Unspecified/AMRAP rep targets remain empty. Load increases require repeated improving performance at the same load (at least two sessions with effort, three without); the engine never treats these sets as having a one-rep ceiling. One done at the straight sets' load moves up or down with them, at the start of the workout and live as they are logged. Recovery suggestions cannot exceed the current load.
  - A set logged without RIR or RPE is read as having met the target it was asked for, so unrated sets (RIR tracking off) still step up at the top of the range and a changed rep range still re-selects the load. When the next weight is too big a jump for the range, the set earns it with reps past the top (up to half the range again), then steps up; past that it holds and says to add a smaller increment. A high-rep set beyond the 30-rep estimate takes a step of 10% or less from the top of its range. A set the program adds (three sets becoming four) starts from the straight set before it, and a lift trained in two rows of one session (a top set and back-off sets) progresses each row from the row prescribed like it.
  - Load/reps calculations are approximate starting points, bounded to 30 effective reps; they do not change PR calculations or guarantee an RIR. Suggestions remain frozen for the session, never pre-log a set, and preserve account-scoped history and bodyweight context.
  - `api/Domain/LoadOptions.cs` supplies fixed increments, uneven available-weight lists, bounds, and next/previous weights independently of progression. `api/Domain/LoadResolution.cs` picks each exercise's own rule, then the account equipment rule (`api/Domain/EquipmentGroups.cs`, keyed on equipment and load model), then the app default. Plate-held and weighted bodyweight exercises share Plate-loaded, while weight-stack machines (assisted pull-up machines included) have no group; medicine balls default to 1 kg. Rules use a fixed step or an available-weight list. Rules belong to the active gym profile (`api/Services/GymProfileService.cs`); machine, Smith machine and cable progression reads history from the same gym only, except that a set with nothing to go by there starts from the gym that last trained it (`api/Services/WorkoutService.OtherGymHistory.cs`). Edit equipment defaults in **Settings → Weight increments** and individual rules under **Weight settings** in exercise details or the active exercise menu.

  RPE decides the pace, a hard or missed session holds, and a lift that has not moved for two
  sessions is offered a lighter week. Strength is estimated with Epley extended by reps in
  reserve (up to 12 effective reps) — a set is rated as if it had been carried to failure — and a set outside the range
  that equation holds produces no estimate rather than a misleading one. Separate rep PRs are
  more reps than ever at a weight used in an earlier workout, compared by exercise, load model, resistance mode, and
  the weight as entered. The reps must also beat every set at a harder weight (50 kg × 10 is no best after 60 kg × 12;
  for assistance, less help is harder). Bodyweight sets compare by what was added or taken off, so a day's scale weight
  neither blocks nor makes a rep record; a weighted set with its weight left blank is unknown and ineligible. Strength
  baselines also separate stored load models, so a corrected catalog entry cannot compare old entered kilograms with
  total bodyweight resistance, and help entered as a plain weight never estimates strength. An exercise is its library
  id, so a renamed one keeps its records. A first exposure establishes a baseline, ties do not win (including one
  weight stored rounded and unrounded), and high-rep sets can earn rep PRs without an e1RM. A rep record is shown as
  the set that earned it, such as "62.5 kg × 10". A timed set follows the rep rule in seconds: a longest hold beats
  every earlier hold at its weight or a harder one, and seconds are never compared with reps. The heaviest weight is a
  record of its own whatever the reps ("Heaviest 100 kg"; "Lowest assist 15 kg" where the number is help), once an
  earlier workout gave a weight to beat. Each belongs to one set of the workout, not to every step on the way up. A timed
  exercise's own page charts its longest hold and lists the longest and heaviest one. The open workout applies the same rules (`web/src/lib/livePr.ts`). Live celebrations, set markers (`pr-set-tag`), and exercise history badges
  (`session-exercise-best`) name each kind of record, while counting
  each exercise once in session PR summaries. Technique sets (partials, lengthened and integrated partials,
  myo-reps, drop sets) count as sets and volume but never as strength: they set no records, raise no bar
  a later set must beat, and leave the strength trend alone. Their progression learns only from the
  same technique, and one that follows straight sets starts at the straight-set load. Every suggestion says
  in words why it changed, and a program's own reps and RPE are never overwritten.
- Overview keeps the next-workout action compact and leaves ongoing workout recovery to the global
  resume panel. Three summary cards show total workouts, working sets, and training time. Its weekly circle fills against the active program's current week and attempt:
  completed training slots count, rest days are excluded, and skipped workouts do not count as
  completed. Program weeks can span more than seven calendar days. Without an active program,
  no weekly target is invented. The calendar separately reports recorded completed workouts for
  the selected Monday-Sunday week. Step a week with the arrows, or tap the week's name to open a month calendar with year shortcuts and jump to any week. Day details, progress, bodyweight, and history remain.
- The Body tab shows completed working-set coverage by muscle for the last week, month, or three
  months. Each set credits its primary muscle fully and secondary muscles at half weight; fixed
  weekly bands keep the map colors consistent, and unresolved exercises are listed as unattributed.
- A rest timer that survives a locked phone: it is stored as a deadline rather than a countdown,
  the screen is held awake while it runs, and the end tone is queued on the audio clock ahead of
  time so it still sounds with the screen off. If the browser closes the app outright, the timer
  is still correct on return and reports what was missed. The displayed remainder never exceeds
  the configured duration, including immediately after starting or extending rest.
- A timed set's completed countdown is saved into its draft even while another exercise is open.
  The duration survives recovery, but logging remains explicit: finishing a workout still leaves
  out every unlogged set. In the logger, press Enter or leave the weight field to save a typed
  load. Clear the field to record an unknown load.
- Programs run in phase order: finishing or explicitly skipping every training slot completes a
  phase, and the next Monday starts the following phase. The final phase moves the program to
  Completed; programs created by an agent wait in the library until you make them active.
  Carry targets stated as strides, steps or distance in coaching notes retain their unit beside
  the printed count. The carry stopwatch measures elapsed time until stopped; those targets do
  not become countdown seconds. Saved workouts with matching bare targets recover that unit on read.
- Prescriptions keep per-set techniques such as partial reps, lengthened partials, and integrated partials. Row
  instructions for top- or bottom-half ROM work are recognized too, including fractions such as `1/2`, `½`, and `3/4` of the
  range of motion and compound sequences such as 7/7/7; the printed rep notation stays, and when the note spells out the same
  segments inside one set the rep target is their total (21 for 7/7/7). The active workout labels the sets a technique belongs to.
  Low feeder effort keeps its printed range beside a `5+ RIR` target without inventing an RPE of 6. When a counted ROM sequence, a
  row-wide failure instruction or a set-specific note conflicts with the printed targets, creating the program stops until the
  user has corrected it or chosen to keep both as printed. Static dumbbell holds, squat walk-outs and stomach vacuums use
  seconds rather than repetitions.
- Kilograms are canonical; pounds are a display conversion.

## Data boundaries

The API remains authoritative for training data. The web client keeps an account-scoped active
workout recovery record and ordered edits in IndexedDB, and the Wear OS app keeps its active
session snapshot, ordered operation outbox, and rest deadline in its private SQLite database so
the user can continue logging through network gaps. Both clients reconcile through server
revisions; the watch holds same-set or finish conflicts for explicit review. The service worker
precaches the static shell only; API responses are `no-store` and never fall back to the SPA
document. The watch stores its revocable device token encrypted with Android Keystore.

The exercise catalog is global and read-only to users: only the seed command writes it. The
production default catalog is checked in at `deploy/exercises.json`; a fresh schema remains empty
until that file is loaded. Drafts of the retired file import leave through the maintenance sweep. A weight that was not recorded stays unknown and is left out of volume
totals rather than counted as zero; a zero weight is a real bodyweight set.

Unfinished sessions stay drafts until the workout is saved, and only completed sets enter history.
No proprietary MacroFactor algorithm, exercise videos, paid programs, or account integration is
included.

## Verification

```powershell
dotnet test                    # API: auth, tenancy, RPE and set rules, seeding, programs, personal API
cd web;  npm test              # unit: unit conversion, prescriptions, the save pipeline
cd web;  npm run build         # strict TypeScript and the production PWA build
cd web;  npm run test:visual   # end-to-end on Chrome at 1440px, plus phone-only checks on emulated phones
cd web;  npm run test:responsive  # every view and dialog at 320-1440px, light theme at 320 and 1024px
cd wear; .\gradlew.bat testDebugUnitTest :app:assembleDebug
```

The end-to-end suites run the real API against a disposable SQLite database and replace the AI
provider with a local stand-in, so Ask AI can be exercised without a paid call. Playwright uses
installed Google Chrome; screenshots are written to the ignored `web/artifacts/` directory. Each run
creates its database in the system's temporary folder and deletes it at the end.

A new spec in `web/tests/` runs on desktop without being listed anywhere. Tag a test `@phone` to run it
on the emulated iPhone too, when a phone behaves differently: its own layout, a sheet, the keypad or touch.
CI splits both suites into parallel parts and retries a failed test once. A test that passes on the retry
is reported as flaky, with its trace attached to the run; treat it as a fault to look into.

## Deployment

See [deploy/README.md](deploy/README.md) for the Neon, Cloud Run, and Vercel setup, the exact
resource names, and how to load the exercise catalog.

### Personal exercise weights

**Settings → Gyms** lists your gyms. Name each one, turn off the equipment it lacks (machines list their plate-loaded and weight-stack builds separately), and choose the one you train at; the start preview also switches gyms, but not while a workout is open. Exercises needing missing equipment are flagged, never changed; an exercise's details can override the equipment list (Auto, Available, Unavailable) for the active gym. A new gym starts with everything available and default weights, or as a copy of another.

**Settings → Weight increments** holds the active gym's equipment defaults as fixed increments or available-weight lists (for example 2 kg dumbbells or cable weights of 2.5/5/7.5/10/15/20). One **Plate-loaded** setting covers bars, plate-loaded machines, plate-held movements, and added load on weighted pull-ups/dips and other full-bodyweight moves. Its app default is a 2.5 kg total step; medicine balls default to 1 kg. Weight-stack machines, assisted pull-up and dip machines among them, take no shared setting: each has its own stack, so each can have its own rule. To change one exercise, open it in the Exercises library, or choose **Weight settings** from the exercise's three-dot menu during a workout, then **Edit weights**. Keep the default or adjust the total increment with the stepper; unusual increments can be entered directly. Advanced options include reps-only progression and selectable available weights for uneven equipment. For equipment loaded on both sides, the editor also shows the equivalent per-side change. Plate-held and weighted bodyweight exercise rules use total change. Individual rules are managed with the exercise, rather than listed in Settings. Rules belong to the active gym and follow the exercise across programs without editing the shared catalog; while a workout is open that is the gym it was started at. An exercise's own weights stay its own even when they happen to match the gym's default, until you choose the default again. Use the same load convention as your logs: per dumbbell, or total barbell/machine/added load. An increment keeps the unit it was typed in: after switching between kg and lb it reads as the nearest step that unit's equipment has (2 kg dumbbells read as 5 lb), and switching back shows exactly what was typed. Available-weight lists are physical weights and are only converted for display.

Weight editing opens a focused dialog from Settings, exercise details, or the active exercise menu. Available-weight lists use a multi-select picker with checked selections and an optional field for unusual weights. Exercise details show a compact weight summary and a single empty-state message until there is recorded workout history, without empty charts, record cards, table headings, or a disabled history action. Exercise details separate Progress from History. History shows each completed workout, its program name (or standalone status), and performed date; expanding a row reads the session on demand and shows only this exercise's logged sets, loads, reps or duration, and tracked effort. Muscle breakdown rows include cropped diagrams and expand to show all contributing lifts in the selected window, weighted with the same primary/secondary set credits; linked lifts open the same exercise detail modal as the exercise library. The desktop program completion ring uses larger completed/total text.

The load-settings migration removes named reusable weight stacks and their references after copying each owner's saved step or list into the referring exercise/equipment rule. Existing exercise overrides stay intact. When merging former Plate and Added load defaults, the existing Plate-loaded rule wins; if absent, a configured Plate rule wins, then Added load. Former group rows are removed. Downgrading restores the old schema but does not reconstruct deleted stack names or former group divisions.

**Settings → Weight unit** switches between kg and lb. Exercise settings use that unit and are stored in canonical kilograms. Saved weights are converted when the unit changes, not reinterpreted. Available-weight lists are sorted and deduplicated; manual logging remains free to record the actual load. New workouts and exercise swaps use these settings for progression, including added load and assistance; changing settings leaves existing workout drafts and completed history untouched. Choose **Use default** to restore the inherited equipment or app rule. Concurrent edits are rejected with a reload action.

## Mobile performance architecture

On compact screens the exercise-library search stays below the top bar while the list scrolls.
The cards describe the movement; past sets stay in the exercise details, not on library cards.
Progress identifies the selected session separately from the chart range. A dash is an absent
value, not zero; a loaded set above 12 reps including reps in reserve does not yield a 1RM estimate.
The chart places workouts by date, so a break keeps its real length, and thins a long record to what the
plot can show while every workout stays selectable. History has its own paged read (20 workouts,
growing to 80 a page) and an optional `year`, so opening it reads the same amount however long it is.

The web/Android shell uses `/api/bootstrap/launch` for account/preferences, the active workout,
next workout, active program summary, and navigation counts (plus an empty `imports` list that older installed apps read). The full
`/api/bootstrap` and workout mutation response contracts remain available to Wear and older clients.
Catalog/program/template reads load on demand; account-scoped in-flight reads share a bounded
three-request pipeline. Committed resource generations retain unchanged resources across refreshes.
Pending preferences and workout recovery updates take precedence over older shell responses.

PR attribution and completed-history baselines use rebuildable, versioned database read models.
Ordinary set patches reuse those baselines. A chronological completion can append; a deletion,
backdated completion, or historical edit rebuilds attribution in bounded source batches. Progress
uses a daily, generation-keyed durable aggregate and a bounded memory cache; cold rebuilds load
64 sessions at a time. Neither cache changes the source of truth. History lists use deterministic
cursor summaries and fetch full exercise/set detail only when expanded.

The logger observes detailed recovery updates separately from the shell and memoizes set rows
against their actual display inputs; local persistence still precedes rest and auto-advance.
Last-performed metadata, program details, and exercise-insight ranges reuse the bounded memory-only
view cache, scoped by account and server resource generations. Completed calendar aggregation uses
a short, history-generation-keyed server cache; active workout activity is always read live.
Cursor pages from the current client omit repeated total counts; older clients retain their totals.
Catalog identity lookups reuse seed metadata, including inactive identities, with custom rows kept
account-scoped. Optional code and font files cache after a successful fetch, with MIME validation;
HTML fallbacks, API responses, and training data never enter that runtime asset cache.

Elapsed/rest displays tick in their own visible components. Sheet pointer writes and navigation
indicator geometry updates are coalesced into animation frames. Optional feature CSS loads before
the shell stylesheet in a stable order, preserving themes and motion values. Prefetching responds
to navigation intent and warms one likely workout view while idle, respecting constrained connections.
The offline precache retains workout/recovery dependencies and defers optional settings/chart
assets.

See [PERFORMANCE.md](PERFORMANCE.md) for local measurements, repeatable checks, and release limits.

### Save and recovery integrity

The app prepares the next workout automatically after a successful online launch. Use the usual Start action when the server is slow or unavailable: the saved workout opens at once and can be started without waiting. While the server is still being asked, its own plan replaces the saved one as soon as it answers, and the screen says so when the saved targets are old or another workout is next. A workout with no saved copy waits for the server. One prepared workout can be started for up to seven days. Sets, timing, rest and finish are saved on the device and sent in order when the account reconnects. An open workout on another device delays sync. If the plan was edited elsewhere meanwhile, the workout stays as it was started and still completes its day; the app asks once whether to switch to the newer plan, with a second question that shows what goes when sets are logged, and exercises edited elsewhere are never offered to later workouts from the older copy. If the day was already done or removed, the server saves the logged workout separately. Starting any other workout or changing the exercise list still requires a connection.

New workouts preserve the entire start plan, including removed exercises, notes, rest and suggested loads. Existing workouts without a complete snapshot restore only their surviving exercise baselines, with this limitation shown before restoration. Logged work is retained.

**Editing a program.** Choose **Edit program** from the menu of the active program (or one in the library) to open it in the same block/week/day editor used to build a program. In the active slot, the run's history is protected: every day already done, skipped, or ticked off, and every day of an earlier week, is shown with a lock and cannot be edited, reordered, moved, or removed; weeks holding passed days cannot be deleted or moved, and nothing can be added before the week in progress. Everything ahead (the rest of the current week and all later weeks) can be renamed, rewritten, reordered, moved, added, or removed, and the day with an open workout stays in its week. The run follows the new shape: removed or moved days drop out of the week's checklist, new days join it as pending, and a week whose remaining days are all passed moves on. Edits to one movement in the day dialog, the finish-time program update, and phase-wide swaps skip locked days, and a locked day's dialog is read-only. The server enforces the same rules (`PUT /api/programs/{id}/plan`, revision-checked and idempotent), so a stale or hand-built request cannot change the past. A superset stays in one piece while its day is reordered, and **Save changes** in a day only puts its edits on the page: **Save program** is what stores them.

Finishing can update repeated movements in the same block or whole program. The server previews changed fields and affected day revisions; the program edits and finish commit together with an idempotent operation identity. A changed day refuses the entire finish for review. Session-only and offline finishes remain available.

A workout finished on the watch asks the same question on the phone or in the browser the next time the app is open without a workout under way. The finish keeps the plan as it stood before unlogged sets and exercises were left out (`WorkoutPlanReviews`, one row per workout, removed with the answer, with the workout, or after 14 days). `GET /api/bootstrap/launch` names the waiting workouts in `planReviews`; `POST /api/workouts/plan-reviews/next` returns the newest one a later workout can still take changes from, and `POST /api/workouts/{id}/plan-review` saves the answer. Leaving every change on that workout, or closing the question, settles it on every device. Finishing in the app never leaves a question behind.

Failed program edits remain visible for retry; refreshing cannot replace them. Failed preferences retain the intended account settings with retry/revert, and unit-dependent catalog refresh and rest-alert confirmation await a successful save. Timed sets freeze when paused on both phone and watch and retain their timer state through navigation and recovery. Terminal workout/account transitions release timers and queued watch edits.

Deleting a history session rebuilds the affected strength trend from surviving exposures without resetting passed program days. Clearing exercise history queues updated Google Health workout data and invalidates the device session-detail reads. Heaviest-load records use the reps of that same set; duration sets supply neither rep volume nor strength evidence. Server set writes enforce the catalog tracking mode.

### Weight entry convention

Live bodyweight PR checks recalculate total resistance from the workout's frozen bodyweight
snapshot after load edits, including offline work and recovered drafts. See
[`docs/BODYWEIGHT_LIVE_PR_REVIEW.md`](docs/BODYWEIGHT_LIVE_PR_REVIEW.md) for the source review and limitations.

Every library exercise declares `weightBasis`: `per_side` or `total`. Dumbbell bench presses and lateral raises use one dumbbell’s weight (`kg/side` or `lb/side`). Goblet squats, shared-dumbbell pullovers and two-hand overhead extensions use the full single dumbbell. Independent paired cables use one side; machine chest presses and leg presses use total plates or the selected stack. A unilateral machine movement still uses its selected load. The catalog and exercise details show the convention, and custom exercise creation offers Total weight or Per side for external loads. The Wear logger also identifies per-side loads.

Progression, available-weight settings, estimated strength and volume continue to use the recorded load, without an automatic factor of two. A per-side setting describes how to enter weight; it does not say how many implements or sides a set trains. Historical numbers are unchanged because earlier entry conventions cannot be inferred. Existing custom exercises default to total. [Full exercise classification](docs/EXERCISE_WEIGHT_BASIS_AUDIT.md).


## Personal API

Under **Settings → Connected apps → Personal API tokens**, select **Manage tokens** and create a named token for the agent. Copy it into the agent’s credential store when it appears. Expiring tokens can be replaced and any token can be revoked from Settings. The API uses `Authorization: Bearer <token>` for workout history, program details, exercise history, and training progress. Tokens read; a token made with **Allow creating programs** can also add programs and custom exercises. Next-workout includes an external warm-up ramp, sized to the prescribed number of warm-up sets and the available gym loads.

### Creating a program from a document

1. In Settings → Connected apps → Personal API tokens, create a token with **Allow creating programs** on. Tokens made before this option existed cannot create programs, and a token's permission cannot be changed later.
2. Give your agent the token and the API specification link, once.
3. Attach the PDF, spreadsheet or image and ask the agent to add it to Workout. **Workouts → New → Add from a PDF** shows these steps in the app.
4. The agent asks you about anything the document leaves open: which version to follow, an exercise it cannot match, a detail it cannot read, or instructions that contradict each other.
5. The finished program appears in your library. It is not active until you choose **Make active**, and you can correct it with **Edit program**.

The agent reads the document, so how well it is read depends on the agent. The app checks structure, limits, exercise links and contradictions, but it never sees the original and cannot tell when something was misread. Compare the program with the document before you train from it. The agent must be able to send POST requests with a bearer token; a chat that cannot call an API cannot do this. A token cannot edit, activate or delete a program, or change logged workouts.

The format and the routes are described in [`docs/PROGRAM_DOCUMENT_V2.md`](docs/PROGRAM_DOCUMENT_V2.md).

### Reads for agents

Two reads are made for agents:

- `GET /api/personal-api/next-workout` names the active slot's next pending day (the same day the app's Overview names: the active program's next day, else the active standalone workout, else the first saved workout as a library suggestion) and plans it with the start preview's own pass, so each set carries the load, reps and effort Start would pre-fill today, the program's prescription, and the app's reason. Nothing is saved. A load the planner cannot know (a %1RM set before a one-rep max exists, a warm-up, a reps-only movement) stays `null` with `loadUnknownReason`. `status` is `ready`, `workout_in_progress` (the plan is still the next pending day), `nothing_pending`, or `no_active_slot`. Loads are kilograms; `unit` is the user's display unit.
- `GET /api/personal-api/trends?range=6m|1y|all&timeZone=…` returns, for up to ten requested exercises (`exerciseId`, repeatable) or the eight most-trained in the range, best estimated 1RM and known volume per week (6m) or month (1y, all), read from the same cached exercise insight the app charts, plus muscle-group balance for the same range. Unknown loads stay out of volume and mark the period `partial`.

The tool gateway gives an agent the same read-only tools Ask AI uses, including ones with no matching route (the active workout in progress, per-set exercise progression):

- `GET /api/personal-api/tools` lists the tools with each one's argument schema; `POST /api/personal-api/tools/{name}?timeZone=…` runs one with the JSON body as its arguments (an empty body means none) and returns `{ "ok": true, "data": … }`. Seven tools are available: workout history and detail, exercise progress, exercise catalog, program overview, muscle balance and the active workout. Nutrition summary is not, because it calls the Nutrition app; Ask AI's next-workout and trends tools are not, because the two reads above already give a token the same data. `X-Personal-Api-Tools-Version` names the contract version; a tool's name and arguments change only deliberately, though its description may be reworded.
- It accepts a personal token only; a signed-in browser or watch session gets 403. `timeZone` (an IANA zone) is required to run a tool, and dates in results follow it. Errors are `{ "message": … }`: 404 for an unknown or unavailable tool, 400 for invalid arguments or time zone, 422 when the result is too large (narrow the request) and 500 for a server failure.
- Weights in tool results follow the account's display unit (the result names it), unlike the other operations, which return kilograms. Reps in reserve and RPE are always included, even when the account has turned RIR tracking off: a token you create is not restricted by display preferences.

`GET /api/progress/muscles` and `GET /api/exercises/{id}/insight` also accept the longer ranges (`6m`, `1y`, `all`; insight already had `6m` and `all`).

When the token is created, Settings shows it once beside the **API specification link** (`/api/personal-api/openapi.json`), each with its own copy button; the specification describes every supported operation. In Meta Muse, ask Muse to create a Custom Connector using that specification, then enter the token through the credential setup.
