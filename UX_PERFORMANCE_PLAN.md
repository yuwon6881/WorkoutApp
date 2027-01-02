# WorkoutApp speed and feel plan

Status: proposed 2027-01-02 against master `216ea92d`, built 2027-01-03. All seven phases are in, except what "Outcome" lists as left out.

Eight read-only agy audits (Gemini Neon, six on High, two on Medium) reported 83 findings. Claude then checked the ones that decide the order below, live on a private copy or by reading the code. agy's second pass, meant to attack every finding, did not run: Gemini's five-hour limit ran out.

Evidence marks: **Live** = reproduced or measured. **Code** = Claude read the code and it does what is claimed. **agy** = agy's claim only; check it before building it.

Raw reports with quoted code: `scratchpad/audit-2027-01-02/` (git-ignored). IDs such as L4-3 point into them.

## Measurements to beat

Pixel 7 profile, processor slowed 4 times, local server, middle of five tries. Development PC, not a real phone.

| Action | Press to first change | Longest stall | Script time |
|---|---:|---:|---:|
| Tick a set | 147 ms | 124 ms | 271 ms |
| Overview to Workouts | 204 ms | 183 ms | 81 ms |
| Open the exercise menu | 167 ms | 158 ms | 75 ms |
| Tap an exercise tab | 164 ms | 160 ms | 96 ms |
| Open the full-screen rest | 154 ms | 146 ms | 68 ms |
| Minimise and resume | 99 ms | 265 ms | 142 ms |
| Swipe to the next exercise | 55 ms | 180 ms | 131 ms |

| Other | Now | Reference |
|---|---:|---|
| Startup JavaScript, gzip | 132.0 KB | 97.8 KB on 2026-11-01; the repo's limit is 101.3 KB |
| Startup CSS, gzip | 25.0 KB | limit 29.4 KB |
| "Save workout" locked after Finish, 0.3 s server | 0.42 s | 0 |
| The same, 3 s server | 3.07 s | 0 |
| Work while idle, no rest running | almost none | keep |

## Outcome

Left out while building, after reading the code each item names:

- **7.6, waking the watch by alarm.** A late buzz is worse than battery use, and only a real watch can show whether it comes late.
- **3.2, startup code back under 101.3 KB.** It came down from 132.0 to 117.3 KB gzip (styles 25.0 to 23.1 KB); React alone is 72 KB. CI now fails a build above 117.5 and 23.5 KB.
- **6.7, a second sheet timing for page panels, and 6.2, a rubber band past an opened set row.** The first is meant to differ; the second would have shown a gap behind Delete.
- **7.5 on round watches.** Delete and its row grew with the face. The digits could not: a round face has no room left above or below them. Square faces gave up their margins, so every key there is larger.

Found on the way:

- Capacitor's own system-bar code put the phone's theme back over the app's just after launch, so 7.1 also goes through the activity's theme, which that code reads.
- The first tick after opening a workout in a browser built the sound engine before it could be drawn. It is now built asleep once the workout has opened, and the tick only wakes it.
- Unticking an earlier set could hide the running rest of a later one while that rest was still waiting to be sent.

Measured on one PC slowed four times, old and new in turns, in milliseconds to the first drawn frame: the first tick 950 to 84, later ticks about 98 to 81 with script from 185 to 135. Opening each page from cold, and reopening into a workout, came out level within the noise.

Still to be judged on a real phone and watch: everything in phase 7, and how the gestures feel under a finger.

## Phase 1: how logging feels

Highest value: these happen in nearly every workout.

| # | Change | Evidence | Size |
|---|---|---|---|
| 1.1 | Let the tick finish before the page turns. After an exercise's last set the row is gone 27 ms after the press, so its tick and sweep are never seen. Hold the page about 280 ms; saving and the rest still start at once; no hold under reduced motion; cancelled by any other action. `useAfterLog.ts` (L3-2) | Live | Small |
| 1.2 | Unticking a set ends the rest that set started, here and on the watch. A newer rest stays. `Workout.tsx` (L4-3) | Live | Small |
| 1.3 | Open Finish with "Save workout" ready when the plan was not changed. Today every program workout waits for one server answer first. Keep the wait only when something in the plan differs. `useFinishPlanUpdate.ts`, server flag (L6-2) | Live | Medium |
| 1.4 | The rest bar slides away instead of vanishing (now gone in 10 ms), also from full screen. `WorkoutRestDock.tsx` (L3-3) | Live | Medium |
| 1.5 | Swiping right on a set row goes to the previous exercise. It does nothing today, and rows fill the middle of the screen. Left still opens Delete. `SwipeableRow.tsx`, `useHorizontalSwipe.ts` (L4-1) | Live | Medium |
| 1.6 | Give back press feedback on touch. The build step that removes sticky hover also removes the pressed look from Overview's Start button and the rest bar's expand button. `web/scripts/hover-media.ts` (L3-1) | Live | Small |
| 1.7 | "Log set" on a timed set that has not started opens its timer instead of shaking the row. `WorkoutLogAction.tsx` (L4-4) | Code | Small |
| 1.8 | On Android, −30, +30 and Skip move the countdown first. They wait for the phone's storage today. `useWorkoutRest.ts`, `nativeRestImport.ts` (L2-5) | Code | Small |
| 1.9 | Move the personal-best message off the exercise tabs and name, which it covers for 4.5 s just after a set is logged. Show a picture of the new place first. `useAfterLog.ts`, `WorkoutCelebration.tsx` (Claude, from screenshots) | Live | Small |

Done when: each has a browser test that fails today, and `touch`, `workout-gestures`, `workout-rest-clock`, `workout-finish-review` and `quick-dialogs` pass.

## Phase 2: make a tick cheaper

The tick is the heaviest thing the app does, and the most frequent.

| # | Change | Evidence | Size |
|---|---|---|---|
| 2.1 | One storage write per edit. Who filled each value is saved separately after every change, behind the same lock as the set. `useFillProvenance.ts`, `useStopwatchRecovery.ts`, `workoutRecovery.ts` (L2-1) | Code | Medium |
| 2.2 | Stop turning the whole workout into text to compare it; skip parts that are the same object. `workoutRecoveryComparison.ts` (L2-2) | agy | Medium |
| 2.3 | A server answer should not redraw the app shell and the hidden page behind the workout. `useApp.ts`, `queue.ts`, `TabPage.tsx`, exercise strip (L2-3) | agy | Medium |
| 2.4 | Stop the clocks on the covered Overview while a workout is open. (L2-4) | agy | Small |
| 2.5 | Measure sizes before changing them, not after, in pickers, notes and page turns. (L2-7) | agy | Small |
| 2.6 | Keep the audio engine asleep on Android, where the phone plays the rest chime, and between rests on the web. (L2-6) | agy | Small |

Done when: on the same PC a tick shows in under 100 ms with under 150 ms of script. Saving before the rest starts must not change.

## Phase 3: opening the app

| # | Change | Evidence | Size |
|---|---|---|---|
| 3.1 | Run the size check in CI. It fails today and nobody is told. Hold the line at today's size first, then lower it with 3.2. `.github/workflows/ci.yml` | Live | Small |
| 3.2 | Take the workout recovery, merge and logging code out of the startup file when no workout is open. React is unchanged; the growth is app code. `useLiveWorkoutSync.ts`, `workoutFocus.ts` (L1-3) | Code | Medium |
| 3.3 | Let browsers keep the app's hashed files. The live site sends `max-age=0, must-revalidate` for them. One route in `web/vercel.json`. Affects visits the service worker does not cover. (L1-7) | Live | Small |
| 3.4 | The launch read should only read. With an active program it opens a write transaction and takes the account lock on every launch; do that only when a run is missing or a week is over. `ProgramService.Launch.cs` (L1-1, L7-1) | Code | Small |
| 3.5 | Fewer database trips in the launch read: gym, next day and counts are each read more than once. agy counted about 25 trips. (L7-2) | Code, count is agy's | Medium |
| 3.6 | Build the database model while the server starts, not during the first request. `api/Program.cs` (L7-7) | agy | Small |
| 3.7 | Reopening into an unfinished workout: fetch the workout's code straight away, not after Overview's and the sheet's. `page-parts.ts`, `boot-shell.js` (L1-6) | agy | Small |
| 3.8 | Remove dead styles and move page-only styles out of the startup sheet. Prove each class unused first. (L1-4) | agy | Medium |
| 3.9 | Smaller startup reads: no write on each launch, load large cached lists when needed. (L1-9, L1-10) | agy | Medium |

Done when: startup JavaScript is back under 101.3 KB, `opening-times` is no worse anywhere, and reopening into a workout is measured before and after.

## Phase 4: never wait for the network needlessly

| # | Change | Evidence | Size |
|---|---|---|---|
| 4.1 | Keep showing the saved copy when newer data exists. Online, the app hides it and shows placeholders until the server answers; the "Updating" sign already covers this case. Deleted or other accounts' data must never appear. `useCachedViewRead.ts` (L6-1) | Code | Small |
| 4.2 | Close or move on once a change is saved, refreshing behind: program save, week reset, discard, gym availability. (L6-3) | agy | Small |
| 4.3 | Close on the press, with rollback if refused: gyms, deleting a workout, skipping a day, restart. (L6-4) | agy | Medium |
| 4.4 | An older answer must not overwrite a newer edit to gyms or saved workouts. (L6-5) | agy | Small |
| 4.5 | Deleting one workout clears only what depends on history, not the exercise library and programs too. (L6-6) | agy | Small |
| 4.6 | Do not ask the server about closed-app alerts on every rest when they are not set up. `useShellRestTimer.ts` (L6-7) | Code | Small |
| 4.7 | Overview's next workout should not wait for Nutrition, or be planned twice at once. (L1-2) | agy | Medium |
| 4.8 | Ask AI needs a timeout and Retry; closing a slow start must not block Start. (L6-10) | agy | Small |

## Phase 5: one hand, small screens, large text

| # | Change | Evidence | Size |
|---|---|---|---|
| 5.1 | −1 and +1 on the reps keypad, and Next from weight to reps, so a changed set takes fewer taps. Show a picture first. (L4-2) | Code (screens) | Medium |
| 5.2 | Keep Overview's Start visible. At 360 x 640 it sits 142 px below the dock's top edge; at 390 x 844 it clears by 12 px. The guidance says three exercises, the code shows five. The dock's centre button also starts the workout. `NextWorkoutPlan.tsx` (L5-1) | Live | Small |
| 5.3 | While typing a note, shrink the rest bar and hide the strip. (L4-5) | agy | Small |
| 5.4 | No cut-off figures at 360 px or Android text size 1.3, and in the timed countdown. (L4-6) | agy | Medium |
| 5.5 | 8 px between reps and Done, and between the effort choices. (L4-7) | agy | Small |
| 5.6 | Phone on its side: the full-screen rest fits and a set row stays visible. (L4-8) | agy | Medium |

## Phase 6: motion polish

| # | Change | Evidence | Size |
|---|---|---|---|
| 6.1 | One way of leaving for toasts, messages and the minimised workout, and rows that open smoothly where only the arrow moves now. (L3-10) | agy | Medium |
| 6.2 | Gestures that can be caught mid-way: sheets, set rows, exercise pages, dismissals. (L3-8) | agy | Medium |
| 6.3 | Fade the backdrop instead of blurring it more each frame on the web, as Android already does. (L3-6) | Code | Small |
| 6.4 | Pull to refresh moves without re-laying out the page, and springs back. (L3-7) | agy | Small |
| 6.5 | Sliding highlights move by transform, not width and height. (L3-5) | agy | Small |
| 6.6 | Reduced motion respected everywhere. (L3-4) | agy | Small |
| 6.7 | One shared set of sheet timings. (L3-12) | agy | Small |

## Phase 7: Android app and watch

Needs new builds installed and a real phone and watch to judge.

| # | Change | Evidence | Size |
|---|---|---|---|
| 7.1 | No dark flash when opening in the light theme; navigation bar follows the theme. (L8-4) | agy | Small |
| 7.2 | Timed sets end with the phone's own chime and vibration, as rests do. (L8-9, L3-9) | Code | Small |
| 7.3 | Stop Android's own stretch during pull to refresh. (L8-7) | agy | Small |
| 7.4 | Watch: only the countdown redraws each second. (L8-5) | agy | Small |
| 7.5 | Watch: larger keypad keys, above all delete. (L8-6) | agy | Small |
| 7.6 | Watch battery: wake by alarm instead of staying awake through rests. Risky: a late buzz is worse than battery use, so measure first. (L8-2) | agy | Medium |
| 7.7 | Phone: keep the rest in memory rather than reading storage every second. Keep the one-second redraw. (L8-1, part) | Code | Small |
| 7.8 | Shrink the Android code. Small gain, can break plugins. Last. (L8-3) | Code | Small |

## Needs the owner's decision

| Idea | Why | Size |
|---|---|---|
| Edit a finished workout (L5-2) | A typo can only be fixed by deleting the whole workout. Checked: the server refuses every change after Finish. | Large |
| Log a past workout (L5-7) | No way to add yesterday's session. agy's claim. | Large |
| Edit a day from the week list (L5-3) | agy counts 7 to 8 taps today. | Small |
| Ask before disconnecting a watch or Nutrition (L5-5) | Both act on one tap; checked in code. agy adds New chat in Ask AI and skipping a day. | Small |

## Left out, and why

- **"The app recalculates styles 100 times a second while resting."** agy's measuring script caused it. A clean measurement gives 11 a second while resting and 0 when idle.
- **Stop redrawing the phone's rest notification every second (L8-1).** Deliberate: Xiaomi's rear display does not draw the system countdown.
- **Faster set saves on the server (L7-3).** The code is as described, but the tick does not wait for the server.
- **Fewer database checks while a device waits for changes (L6-8).** Deliberate, for changes made during a deploy.
- **Delay the background loading of pages (L1-5).** It already waits for idle time.
- Smaller items (L4-9, L4-10, L5-4, L5-6, L5-8 to L5-12, L6-9, L7-4 to L7-6, L7-8, L7-9, L8-8, L8-10, L8-11, L1-8, L1-11, L2-8, L3-11) stay in the raw reports for a later round.

## How the work runs

1. agy writes, Claude briefs, reviews every diff and runs the checks. One worktree and branch per phase (`agy/ux-phase-N`), nothing pushed without the owner's word.
2. Before a phase starts, agy on High tries to disprove that phase's **agy** items. Those that fail are dropped.
3. Neon High for phases 1, 2, 4 and 6 and the server work in 3; Medium for 5, 7 and the small style items.
4. Order: 1, 2, 3, 4, 5, 6, 7. Phases 1 and 2 share files and must follow each other. The server items 3.4 to 3.6 can run beside phase 1.
5. Each phase ends with typecheck, standards, unit tests, build, the affected browser suites, the jank figures above, and before and after pictures for anything visible.

## Not verified

No real phone or watch, no production database timings, no cold-server timing. agy's review of all 226 screenshots did not run; Claude looked at 22 of them.
