# WorkoutApp QA / Acceptance Test Findings (QAT)

Tester: Claude (QA session). Date of run: 2026-12-04/05 (local TZ Asia/Kuala_Lumpur, UTC+8; server UTC).
Status: **Final (limited-depth pass; see "Not tested").**

## Test environment

- API: `api/Workout.Api.csproj` (Development, SQLite scratch DB seeded with `deploy/exercises.json`, 439 exercises), `Auth:MaxUsers=2`, http://127.0.0.1:5183.
- Web: production build (`npm run build`) served by `vite preview` on http://localhost:5182 (API proxied). Some early checks were on `vite dev`.
- Identity: `web/tests/mock-idp.mjs` on :5185 (FitnessAccount itself was NOT run; only the mock OIDC provider).
- Users: `e2e-lifter` (A) and `qat-b` (B) – two accounts for cross-user checks.
- Drivers: built-in browser pane (initial exploration), Playwright/Chrome scripts (sizes 375/390, 768, 1440; dark+light), and direct HTTP calls against the API.
- Only local hosts/test data were used. Source, tests, migrations and fixtures were not edited (no commit made).

## Existing test suites

| Suite | Result |
| --- | --- |
| `npm run check:docs` | pass |
| `npm run check:standards` | pass |
| `npm run typecheck` (`tsc -b`) | pass |
| `npm test` (vitest) | pass – 204 files / 1273 tests |
| `npm run build` | pass |
| `dotnet test tests/Workout.Tests.csproj` | pass – 1522 / 1522 (see note) |
| Playwright `test:visual`, `test:responsive` | **not run** (see "Not tested") |

Note: a first `dotnet test` run with `--artifacts-path` outside the repository failed 183 tests with `deploy/exercises.json was not found` (`tests/CatalogLocation.cs` walks up from the test output folder). Re-run with the default output path: all green. That is an environment sensitivity of the test helper, not an app defect (see WKT-014).

---

## Findings

(Severity scale: Critical / High / Medium / Low / Cosmetic.  "Unconfirmed" is stated explicitly.)

### API validation / robustness

#### WKT-001 – Custom exercise API accepts arbitrary muscle and equipment values (Medium)
- Area: Exercises → custom exercise (`POST /api/exercises/custom`)
- Repro: signed in, `POST /api/exercises/custom` `{"name":"Zzz1","muscle":"Wings","equipment":"Barbell"}` and `{"name":"Zzz2","muscle":"Chest","equipment":"Spaceship"}` (headers `Origin` = app origin, `X-Workout-Request: 1`).
- Expected: 400 – muscle and equipment must come from the supported lists (the UI offers dropdowns only).
- Actual: 200. `GET /api/exercises` then returns `muscle:"Wings"`, `equipment:"Spaceship"`, category `Free Weights`. An invalid muscle cannot be attributed on the Muscles tab (counts as unattributed) and breaks library muscle/equipment filters and gym-availability mapping.
- Suggested fix: validate against the same constants the catalog/UI use in `ExerciseService.CreateCustom` (reject unknown values with 400, like `Choose reps or time.` already does for trackingMode).

#### WKT-002 – Custom exercise accepts `loadStepKg: 0` (Low)
- Repro: `POST /api/exercises/custom` `{"name":"Zzz4","muscle":"Chest","equipment":"Barbell","loadStepKg":0}` → 200 (`-1` and `1e6` are correctly rejected with "Load increment must be between 0 and 50.").
- Expected: step must be > 0 (a zero step cannot produce a next/previous weight; the message even says "between 0 and 50").
- Suggested fix: reject 0 (or treat as "use default"); fix message.

#### WKT-003 – Raw framework exception text returned in 400 bodies (Low, information disclosure)
- Repro: `POST /api/templates` with body `{bad json` or empty body; `PUT /api/training-check-ins/2026-12-04` with `{"energy":1.5}`; `PUT /api/training-check-ins/notadate`.
- Actual: `{"message":"Microsoft.AspNetCore.Http.BadHttpRequestException: Failed to read parameter \"TemplateInput input\" from the request body as JSON. ..."}` – internal type names and parameter names are exposed and the text is not user-presentable.
- Expected: generic "The request was not valid." (or field-level message) without exception type/stack info.
- Suggested fix: map `BadHttpRequestException`/`JsonException` in the global exception handler to a fixed friendly message.

#### WKT-004 – Template/prescription RIR and tempo are not validated (Low)
- Repro: `POST /api/templates` with a set `{"rir":"banana"}` → 200; `{"tempo":"abcdefghijklmnop"}` → 200. (Logged-set PATCH correctly rejects `rir:"banana"`: "RIR must be between 0 and 4, 5+, or unknown.")
- Expected: same RIR vocabulary and a tempo format/length limit on prescriptions.
- Impact: junk reaches the target column / progression text; inconsistent with logged-set validation.

#### WKT-005 – Idempotent template-create replay answers 409 instead of returning the original row (Low)
- Repro: `POST /api/templates` twice with the same `idempotencyId` → second call `409 "This change was already saved."` with no body of the created template.
- Expected (for an idempotency key): same 200 + original payload, so an offline-outbox retry whose first response was lost can finish cleanly. (Confirm how the client outbox treats the 409 – unconfirmed.)

#### WKT-006 – Set weight stored/echoed with unbounded precision (Low)
- Repro: `PATCH /api/workouts/{id}/sets/{setId}` `{"weightKg":100.123456,...}` → stored `100.123456`; typing `100.555` kg in the logger keeps `100.555`; lb entries are converted to 15-digit kg values (135 lb → 61.234969951354785 kg).
- Expected: round to a sane precision (e.g. 0.01 kg) at write time so volume/e1RM/history compare cleanly; round-trip display is currently OK (135 lb round-trips to 135).

#### WKT-007 – Server accepts logging sets out of order; leaves ordinal gaps (Low)
- Repro: log set 1 and set 3 of a 3-set exercise via API, leave set 2 unlogged, finish. History shows two sets with `workingSetOrdinal` 1 and 3.
- Expected (README: "sets are logged by their own tick, in order within each exercise"): either the server enforces order or finish renumbers working sets 1..n. UI blocks it, API does not.

### Weight / reps entry (active workout)

#### WKT-008 – Invalid weight stays displayed while the server keeps the last valid keystroke (Medium)
- Repro (desktop, pointer): open active workout → click set 1 kg field → select all → type `99999` → Tab.
- Actual: field shows `99999`, inline error "Weight must be between 0 and 1,000 kg." appears in the sheet footer, but the server holds `999` kg (the last intermediate keystroke that was valid, saved while typing). Field and stored value disagree; Finish was not verified in this state.
- Expected: either clamp/refuse invalid keystrokes, or revert the field to the last saved value on blur, so what is shown is what is stored.
- Related: `-5` is silently turned into `5` (sign stripped), clearing the field reverts to the previous value (cannot return a weight to "unknown").
- Evidence: Playwright run, server `GET /api/workouts/active` after each entry (`weight "99999" -> field="99999" server=999kg`).

### Accessibility / layout

#### WKT-009 – Brand link has no accessible name at medium width (768 px) (Medium)
- Repro: viewport 768×1024, any tab; the sidebar icon-rail `a.brand` link has empty text and no `aria-label`.
- Expected: accessible name "Workout" (the compact layout's `a.brand.mobile-brand` has text).
- Fix: add `aria-label` when the wordmark is visually hidden.

#### WKT-010 – Compact brand link and body-map regions are below the 44 px target (Low)
- 375 px: `a.brand.mobile-brand` is 127×35 (<44 high).
- 375/768 px Muscles tab: body-map `<path>` regions named "Neck: not trained" 13×19, "Traps…" 46×13, "Triceps: 1 set" 89×32, "Adductors…" 16×43 etc. are focusable/hover targets below 44 px. CLAUDE.md requires 44 px targets on compact/medium (map regions may be a justified exception – unconfirmed intent; a list alternative exists beneath).

### Docs

#### WKT-011 – README catalog count is stale (Cosmetic)
- README says the catalog consolidates ten pairs "into 421 shipped movements"; `--seed-exercises=deploy/exercises.json` reports `Seeded 439 exercises … 858 aliases`.

#### WKT-014 – `tests/CatalogLocation.cs` makes 183 tests fail when build output is outside the repo (Cosmetic / test-infra)
- Using `dotnet test --artifacts-path <outside repo>` fails all catalog tests (`deploy/exercises.json was not found`).

### Exercise library search

#### WKT-012 – Library search: non-ASCII queries match everything; short phrases return unrelated lines ahead of the real movement (Medium)
- Repro (desktop, Exercises tab, search box):
  1. Type `日本` → all 446 cards remain (the query is treated as empty). The only real match would be a custom exercise named "🔥 Curl Ü 日本". Expected: that one card, or the "no results" state.
  2. Type `chin up` → 14 cards; the first nine are "Chest-Supported … Row" movements (apparent fuzzy hit on "chest"/"supported"), then "Assisted Chin-Up"/"Assisted Pull-Up". `pull up` → 25 cards, starting with "1-Arm Dumbbell Upright Row" (substring "up"), "Pull-Up" is not among the first twelve. `PULL-UPS` → first card "Barbell Bent Over Row". `pullup` → 8 correct cards.
  3. `<b>x</b>` → 74 cards (tokens "b"/"x" match substrings).
- Expected (README/CLAUDE.md: "global word-based search … finds a movement however it is spelled … lists name hits first"): same set/ordering for `pull up` / `pull-ups` / `pullup`; exact word/alias hits first; no 1–2 letter token noise.
- Suggested fix: in `web/src/lib/exerciseSearch.ts` drop tokens shorter than 3 letters from substring matching (or require word-prefix matches), keep fuzzy matching as a fallback only when nothing matches exactly, and handle non-Latin queries (Unicode-aware tokeniser).

### Concurrency / paging / errors

#### WKT-013 – `PUT /api/templates/{id}` with `revision: null` bypasses the optimistic-concurrency check (Medium)
- Repro: `PUT /api/templates/{id}` with a valid body but `"revision": null` → 200 and the template is overwritten, whereas a stale integer revision correctly gives 409 ("This changed on another device…").
- Expected: revision required (400) for updates, or at least `If-Match` semantics; an old client/hand-built request currently erases newer edits silently. Contradicts the "revision-checked" guidance in CLAUDE.md.

#### WKT-015 – 429 on import has no `Retry-After` and the copy understates the wait (Low)
- Repro: send more than 10 `POST /api/imports/external` within five minutes (policy `external-import`, `Program.cs` ~line 142: 10 per 300 s). Response: 429 `"That was a lot of requests in a short time. Wait a minute and try again."`, no `Retry-After` header.
- Observed: still blocked after >65 s (window is 5 min). Expected: header and truthful copy ("in a few minutes"). The UI must show something equivalent – not checked in the UI.

#### WKT-016 – History paging: wrong error text and out-of-range page returns data (Low)
- `GET /api/history/summaries?size=0` (also `size=-5`, `size=100000`) → 400 `"Invalid history cursor."` – the problem is the size, not a cursor.
- `GET /api/history?page=999999999&size=20` → 200 with `"page":999999999` but a non-empty `sessions` array (it appears to repeat the first/last page instead of returning an empty page).

#### WKT-017 – Inconsistent program DTO shape (Cosmetic)
- `GET /api/programs` items expose `days` (without exercises) while `GET /api/programs/{id}` exposes `workouts` for the same entity; clients must know both names.

#### WKT-018 – One unexplained "404 (Not Found)" console error on first load of the app with an active workout (Low, unconfirmed)
- Seen in the first page load after sign-in in several Playwright runs while a workout was active (`error: Failed to load resource: the server responded with a status of 404`). It was not visible in the page-level response log (probably a service-worker/cached sub-request), and did not recur on later navigations. The URL could not be identified.

### Extra evidence / notes on earlier findings
- WKT-001 consequence in UI: after creating the "Wings" exercise through the API, the Exercises tab shows a **"Wings"** chip in the muscle filter row (see Playwright output of the Exercises tab). Equipment "Spaceship" produces a junk equipment group.
- WKT-002: `PUT /api/load-settings/equipment/dumbbell` also accepts `loadStepKg: 0.0001` (impractical increment); only negative and >50 are rejected.
- Active workout on desktop shows "Earlier exercises"/"Later exercises" buttons while only one exercise exists (not checked whether they are disabled).

---

## Verified working (so far)

- Auth: sign-in via OIDC mock, first-login provisioning, session cookie, 401 for unauthenticated API calls, CSRF origin + `X-Workout-Request` enforced (403), `MaxUsers=2` cap refuses a third account (403).
- Tenancy: user B receives 404 for every one of A's templates / sessions / sets / custom exercises (GET/PUT/DELETE/PATCH/start); B's lists are empty; A's custom exercises are invisible to B.
- Template create validation: name required/≤120, ≤2000-char note, ≥1 exercise (≤40), 1..24 sets, reps 1..1000, rest 0..3600, RPE 6..10, unknown exerciseId rejected, `repMin>repMax` rejected.
- Logged-set validation: weight 0..1000, reps 1..1000, RPE 6..10, RIR vocabulary, RIR/RPE consistency, stale revision → 409, same mutationId replayed → 200 idempotent, second start while active → 409.
- Preferences / check-in / token validation messages (unit, theme, rest 0..600, sleep 0..24, soreness/energy 1..5, future/ancient dates rejected).
- Personal API tokens: created once (`secret` returned only on create), bearer read OK on `/api/personal-api/next-workout`, 403 on write/session-only endpoints, revoke → 401.
- Calculations (checked by hand): Epley with RIR (80×6 @RIR2 = 101.33; 100×8 @RIR2 = 133.33; 102.5×8 @RIR2 = 136.67), volume (102.5×(8+7+6)=2152.5), PR detection (first exposure baseline, ties not PRs, heavier e1RM = PR), double-progression load step (100×8 across the range ceiling → 102.5), kg↔lb conversion round-trips for 135/225/45/2.5/100.5/315.5 lb.
- Calendar day attribution uses local day (workout started 17:56 UTC / 01:56 local shows on Dec 5).
- Rest timer after logging a set (1:27 remaining after reload), PR card, "Unlog" toggle, workout sheet persists across reload.
- No horizontal overflow at 375/768/1440 on Overview, Workouts, Muscles, Exercises, Import, Settings (dark; light spot-checked at 390).

- Offline: logging two sets with the network off shows "Saved on device … Waiting for a connection to sync", and after reconnect the server holds both sets (rev advanced) and the header says "Synced".
- Multi-tab: a stale second tab editing a set shows "This workout changed on another device. Your on-device copy is preserved." with "Use server copy / Apply on-device copy" instead of overwriting.
- Finish with no logged working set is blocked ("Complete at least one working set before finishing.").
- Import: external-JSON validation messages (not JSON, empty, wrong version, no days, name >120, unsupported field), accept of a 12-day program, program activate, a non-next day startable, finishing a program day records progress, passed days cannot be unticked, week reset needs typing RESET, deleting an active program works.
- History: deleting a session and exercise history clearing rebuild e1RM/volume/progress; clear-history demands a fresh preview revision (409 otherwise).
- Muscles API: primary sets count fully, secondary at half (Back Squat ×9 → Quads 9, Glutes 4.5, Core 4.5); invalid ranges/time zones rejected.
- Gyms: name 1..60, duplicate name rejected, deleting the active gym refused; load-rule bounds for negative/over-range increments and available-weight lists.

## Summary table (severity-sorted)

| ID | Severity | Area | Title |
| --- | --- | --- | --- |
| WKT-008 | Medium | Active workout | Invalid weight stays displayed while the server keeps the last valid keystroke |
| WKT-009 | Medium | Accessibility | Brand link has no accessible name at 768 px |
| WKT-012 | Medium | Exercise library | Search: non-ASCII query matches everything; noisy ranking for short phrases |
| WKT-013 | Medium | Templates API | `revision: null` bypasses optimistic concurrency on template update |
| WKT-001 | Medium | Exercises API | Custom exercise accepts arbitrary muscle/equipment ("Wings" chip appears) |
| WKT-002 | Low | Exercises/Load API | Zero / near-zero load increment accepted |
| WKT-003 | Low | API | Raw framework exception text in 400 bodies |
| WKT-004 | Low | Templates API | Prescription RIR / tempo not validated |
| WKT-005 | Low | Templates API | Idempotent replay answers 409 instead of original |
| WKT-006 | Low | Active workout | Unbounded weight precision stored |
| WKT-007 | Low | Active workout API | Out-of-order set logging accepted, ordinal gaps |
| WKT-010 | Low | Accessibility | Brand link (35 px) and body-map regions under 44 px |
| WKT-015 | Low | Import API | 429 without Retry-After; copy says "a minute", window is 5 min |
| WKT-016 | Low | History API | Misleading cursor error; out-of-range page returns data |
| WKT-018 | Low | Console | Unexplained single 404 on first load (unconfirmed) |
| WKT-011 | Cosmetic | Docs | README says 421 movements, catalog seeds 439 |
| WKT-014 | Cosmetic | Test infra | Catalog tests need output under the repo tree |
| WKT-017 | Cosmetic | API | `days` vs `workouts` naming for the same program |

Counts: Critical 0 · High 0 · Medium 5 · Low 10 · Cosmetic 3 (18 items; WKT-018 and parts of WKT-010 unconfirmed).
No data-loss, authorisation, or calculation defects were found in the areas exercised.

## Not tested / not verified (and why)

This was a time- and context-limited pass; the following were **not** exercised or only touched lightly:
- **FitnessAccount itself** (real OIDC provider, profile/preferences page, central account deletion notice, theme hand-off): only `web/tests/mock-idp.mjs` was used. Session expiry (30-day cookie), sign-out UX, and the sign-in 400/403 screens (cap reached) were not driven in the UI.
- **Playwright suites** (`npm run test:visual`, `test:responsive`) and `wear/` Gradle tests were not run (long, would contend for the shared browser/build output and ports 5182/5183 used by this session).
- **Wear OS companion / watch pairing**, **Android/Capacitor shell**, **push/FCM rest alerts**, **Google Health sync** (needs providers/devices).
- **Ask AI** (no provider key configured; endpoint paths not exercised), **AI program import prompt** content quality.
- **UI-level program editor** (block/week/day builder, drag-and-drop reordering, edit-active-program locks), swap/substitution flows, supersets in the logger, warm-up generator, set-type switching, timed sets, drop/myo/failure technique sets, plate/weight keypad flows, rest range Minimal/Balanced/Maximal, pause/resume timing accuracy while backgrounded, wake lock, chime/vibration. Only server-side rules (and a handful of UI interactions: log/unlog, weight entry, finish guard, options menu list) were checked.
- **Light-theme and 320–768 px visual review of the active workout** (only automated overflow/target/name audits plus a few screenshots); full keyboard-only/focus-order and screen-reader pass; contrast measurement.
- Custom-exercise creation modal, exercise-history clear dialog, Daily check-in UI, Connected-apps/token UI, Gyms/equipment editors (API validation only), Muscles tab visuals beyond the audit, History sheet / session review modal, PWA service-worker update and offline cold start.
- Personal API: only `next-workout` + write-denial + revoke were checked; the other documented read endpoints (`trends`, `history/summaries`, `progress/muscles`, `exercises/{id}/insight`) with bearer tokens were not individually verified.
- Date/timezone: verified the local-day attribution (KL vs UTC) and activity endpoint only; true midnight rollover, DST zones and week-boundary behaviour (Monday start) not verified because finish times cannot be backdated (server rejects `finishedAt` before start).
- Load/performance (10k sets), concurrency stress, and security scanning were out of scope.

## Housekeeping
- Servers started by this session (mock IdP via preview tool, API on :5183 and Vite preview on :5182 via background shell) are stopped at the end of the run; scratch DB and scripts live only in the session scratchpad. `web/dist` was produced by `npm run build` (check it is ignored by Git).
- No source, test, fixture or migration was modified; nothing was committed.
