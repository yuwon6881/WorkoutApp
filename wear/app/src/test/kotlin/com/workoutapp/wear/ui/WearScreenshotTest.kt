package com.workoutapp.wear.ui

import androidx.compose.runtime.Composable
import com.workoutapp.wear.data.NextWorkout
import com.workoutapp.wear.data.SetTimerSnapshot
import com.workoutapp.wear.data.UpNext
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.ui.FakeWorkouts.now
import com.workoutapp.wear.ui.FakeWorkouts.snapshot
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Renders every screen state on small round, large round and square watches. It proves each state
 * composes with realistic data, and the PNGs under build/wear-shots are the visual review surface.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [36])
class WearScreenshotTest {
    private val MIDWAY = snapshot(session = FakeWorkouts.midway, activeExerciseId = "incline").copy(lastLoggedSetId = FakeWorkouts.midway.exercises[1].sets[0].id)

    /** Every watch in CI, where the PNGs are reviewed; one locally unless Gradle is given -PallWatches. */
    private val devices = if (System.getProperty("wear.allWatches") == "false") WATCH_DEVICES.take(1) else WATCH_DEVICES

    // One test for every device: Compose binds its frame clock to the first test's Choreographer, so
    // later Robolectric tests in the same JVM would never run entrance animations to completion.
    @Test
    fun rendersEveryScreenStateOnEveryWatch() {
        assertCountdownMoves()
        assertCrownTicksOncePerChange { Active(snapshot()) }
        devices.filter { it.id != "tall-review" }.forEach(::assertKeypadTakesEveryTap)
        devices.forEach(::printCaptions)
        devices.forEach { device -> assertLastTimeLineFits(device) { Active(it) } }
        devices.forEach { device ->
            (screens() + OutageScreens.all()).forEach { (name, content) ->
                val file = renderScreen(device, name, content = content)
                assertTrue("$name was not written for ${device.id}", file.length() > 0)
            }
            renderScreen(device, "04g-next-workout-scrolled", interact = { root -> repeat(2) { dragBy(root, dy = -0.25f) } }) { Idle(UpNext(NextWorkout("t1", "Upper A", 3, 6))) }
            scrolledOverview.forEach { (name, drags) ->
                renderScreen(device, name, interact = { root -> repeat(drags) { dragBy(root, dy = -0.45f) } }) { Active(MIDWAY, page = 1) }
            }
        }
    }

    @Composable
    private fun Idle(upNext: UpNext?, busy: Boolean = false, error: String? = null) =
        NoWorkoutScreen(upNext, busy, null, error, false, {}, {}, {})

    private fun screens(): List<Pair<String, @Composable () -> Unit>> = listOf(
        "01-pairing-start" to { PairingScreen(null, null, now, false, null, null) {} },
        "02-pairing-code" to { PairingScreen("K7QM2XRP", "2026-09-25T10:36:47Z", now, false, null, null) {} },
        "03-pairing-error" to { PairingScreen(null, null, now, false, null, "Too many requests. Wait a moment.") {} },
        "04-no-workout" to { Idle(UpNext(null)) },
        "04b-next-workout" to { Idle(UpNext(NextWorkout("t1", "Upper A", 3, 6))) },
        "04c-next-workout-long-name" to { Idle(UpNext(NextWorkout("t1", "Lower Body Hypertrophy (Quad Focus)", 12, 11))) },
        "04d-next-workout-refused" to { Idle(UpNext(NextWorkout("t1", "Upper A", 3, 6)), error = "Another workout is next now.") },
        "04e-next-workout-starting" to { Idle(UpNext(NextWorkout("t1", "Push", null, 1)), busy = true) },
        "04h-next-workout-after-finish" to { NoWorkoutScreen(UpNext(NextWorkout("t1", "Lower A", 3, 4)), false, "Workout saved.", null, false, {}, {}, {}) },
        "04f-checking" to { Idle(null) },
        "05-active-set" to { Active(snapshot()) },
        "06-active-set-warmup" to { Active(snapshot(session = FakeWorkouts.warmupFirst)) },
        "06b-active-set-warmup-ramp" to { Active(snapshot(session = FakeWorkouts.warmupRamp, activeExerciseId = "incline")) },
        "06c-active-set-midway" to { Active(MIDWAY) },
        "06d-active-set-very-long-workout" to { Active(snapshot(session = FakeWorkouts.marathon, activeExerciseId = "incline")) },
        "07-active-set-unknown-load-pending" to { Active(snapshot(activeExerciseId = "lateral"), queued = 3) },
        "08-active-set-bodyweight" to { Active(snapshot(activeExerciseId = "dips"), unit = "lb") },
        "09-adjust-load" to {
            ValueAdjuster("Load", "82.5", "kg · suggested", canDecrease = true, onStep = { true }, onDone = {}, destination = { up -> if (up) "85" else "80" }, onType = {})
        },
        "09c-type-load" to { LoadKeypad("Load", 82.5, "kg", {}, {}) },
        "09d-type-load-unknown" to { LoadKeypad("Load", null, "lb", {}, {}) },
        "09b-adjust-rir" to {
            ValueAdjuster("RIR", "1", "Target RIR 1", canDecrease = true, onStep = { true }, onDone = {}, valueColor = com.workoutapp.wear.ui.theme.rirColor("1"))
        },
        "10-rest-countdown" to { Active(snapshot(restEndsAtEpochMs = now + 88_000)) },
        "10d-rest-next-exercise" to { Active(snapshot(activeExerciseId = "incline", restEndsAtEpochMs = now + 88_000)) },
        "10e-rest-next-exercise-long-name" to { Active(snapshot(activeExerciseId = "long-name", restEndsAtEpochMs = now + 88_000)) },
        "10b-ambient-rest" to { AmbientScreen(snapshot(restEndsAtEpochMs = now + 88_000), now) },
        "10c-ambient-set" to { AmbientScreen(snapshot(activeExerciseId = "long-name"), now) },
        "11-rest-done" to { Active(snapshot(restEndsAtEpochMs = now - 500)) },
        "12-overview" to { Active(snapshot(), page = 1) },
        "12b-overview-undo" to { Active(snapshot().copy(lastLoggedSetId = FakeWorkouts.bench.sets[1].id), page = 1) },
        "12c-overview-nothing-logged" to { Active(snapshot(session = FakeWorkouts.nothingLogged), page = 1) },
        "12d-overview-midway" to { Active(snapshot(session = FakeWorkouts.midway, activeExerciseId = "incline"), page = 1) },
        "13-overview-paused-pending" to { Active(snapshot(session = FakeWorkouts.paused), queued = 2, page = 1) },
        "14-overview-reconnect" to { Active(snapshot(), queued = 4, pairingRequired = true, page = 1, notifications = false) },
        "15-set-paused" to { Active(snapshot(session = FakeWorkouts.paused, pausedRestRemainingMs = 45_000)) },
        "16-set-error" to { Active(snapshot(), error = "That didn't work. Try again.") },
        "17-all-logged" to { Active(snapshot(session = FakeWorkouts.allDone)) },
        "18-finish-confirm" to {
            ConfirmDialog(true, "Finish workout?", finishConfirmationMessage(1, 13), false, {}, {})
        },
        "19-finish-pending" to { FinishPendingScreen(2, false, null, false, false, null, null, false, {}, {}, {}) },
        "20-finish-pending-reconnect" to { FinishPendingScreen(2, true, "K7QM2XRP", false, false, null, null, false, {}, {}, {}) },
        "21-conflict-set" to {
            val operation = FakeWorkouts.operation("set", FakeWorkouts.bench.sets[1].id)
            val conflicted = snapshot(conflictOperationId = operation.id, conflictSession = FakeWorkouts.conflictingSetSession())
            ConflictReview(conflicted, operation, "kg", false, null, false, false, null, null, {}, {})
        },
        "22-conflict-finish" to {
            val operation = FakeWorkouts.operation("finish")
            val conflicted = snapshot(pendingFinish = true, conflictOperationId = operation.id, conflictSession = FakeWorkouts.session.copy(revision = 9))
            ConflictReview(conflicted, operation, "kg", false, null, false, false, null, null, {}, {})
        },
        "22b-conflict-rest" to {
            val operation = FakeWorkouts.operation("rest").copy(requestJson = """{"action":"extend","seconds":30}""")
            val remoteRest = com.workoutapp.wear.data.SessionRest(generation = "g2", status = "paused", pausedRemainingMs = 45_000L)
            val conflicted = snapshot(conflictOperationId = operation.id, conflictSession = FakeWorkouts.session.copy(revision = 9, rest = remoteRest))
            ConflictReview(conflicted, operation, "kg", false, null, false, false, null, null, {}, {})
        },
        "23-disconnect-confirm" to {
            ConfirmDialog(true, "Disconnect watch?", "You'll need to pair it again.", true, {}, {})
        },
        "24-active-set-timed-countdown" to { Active(snapshot(activeExerciseId = "plank")) },
        "24b-active-set-timed-countdown-running" to {
            val timerNow = System.currentTimeMillis()
            Active(snapshot(activeExerciseId = "plank", setTimers = mapOf("plank-0" to SetTimerSnapshot(startedAt = timerNow - 15_000, targetSeconds = 45))), timerNow = timerNow)
        },
        "25-active-set-timed-countup" to { Active(snapshot(activeExerciseId = "hang")) },
        "25b-active-set-timed-countup-running" to {
            val timerNow = System.currentTimeMillis()
            Active(snapshot(activeExerciseId = "hang", setTimers = mapOf("hang-0" to SetTimerSnapshot(startedAt = timerNow - 25_000, targetSeconds = null))), timerNow = timerNow)
        },
        "26-active-set-rir-off" to { Active(snapshot(trackRir = false)) },
        "27-active-set-long-title" to { Active(snapshot(activeExerciseId = "long-name")) },
        "28-active-set-weighted" to { Active(snapshot(activeExerciseId = "pullups")) },
        "29-active-set-assisted" to { Active(snapshot(activeExerciseId = "assisted-dips")) },
        "30-adjust-reps" to {
            ValueAdjuster("Reps", "8", "Target 6–8", canDecrease = true, onStep = { true }, onDone = {})
        },
        "31-adjust-seconds" to {
            ValueAdjuster("Time", "0:45", "Target 45 sec", canDecrease = true, onStep = { true }, onDone = {})
        },
        "32-active-set-dropset" to { Active(snapshot(activeExerciseId = "dropset")) },
        "33-active-set-superset" to {
            val paired = FakeWorkouts.session.copy(exercises = FakeWorkouts.session.exercises.mapIndexed { index, ex ->
                when (index) {
                    0 -> ex.copy(sequenceGroup = "A1")
                    1 -> ex.copy(sequenceGroup = "A2")
                    else -> ex
                }
            })
            Active(snapshot(session = paired, activeExerciseId = "bench"))
        },
        "34-active-set-quarter-load" to { Active(snapshot(activeExerciseId = "quarter")) },
        "34b-active-set-heavy-quarter-load" to { Active(snapshot(activeExerciseId = "heavy-quarter")) },
        "34c-active-set-per-side-quarter-load" to { Active(snapshot(activeExerciseId = "per-side-quarter")) },
        "34d-active-set-assisted-quarter-load" to { Active(snapshot(activeExerciseId = "assisted-quarter")) },
        "34e-active-set-pounds-four-figures" to { Active(snapshot(activeExerciseId = "heavy-quarter").let { s -> s.copy(session = s.session.copy(exercises = s.session.exercises.map { e -> if (e.id == "heavy-quarter") e.copy(sets = e.sets.map { it.copy(weightKg = 465.0) }) else e })) }, unit = "lb") },
        "34f-active-set-other-gym" to { Active(snapshot(activeExerciseId = "other-gym")) },
        "34g-active-set-other-gym-per-side" to { Active(snapshot(activeExerciseId = "other-gym-per-side")) },
        "34h-active-set-other-gym-per-side-pounds" to { Active(snapshot(activeExerciseId = "other-gym-per-side"), unit = "lb") },
        "35-adjust-quarter-load" to {
            ValueAdjuster("Load", "102.25", "kg · suggested · last 101 kg × 11", canDecrease = true, onStep = { true }, onDone = {}, destination = { up -> if (up) "102.5" else "102" }, onType = {})
        },
        "35d-adjust-other-gym-load" to {
            ValueAdjuster("Load", "97.5", "kg · suggested · other gym 110 kg × 10", canDecrease = true, onStep = { true }, onDone = {}, destination = { up -> if (up) "100" else "95" }, onType = {})
        },
        "35b-type-quarter-load" to { LoadKeypad("Load", 102.25, "kg", {}, {}) },
        "35c-type-widest-load" to { LoadKeypad("Load", 2204.25, "lb", {}, {}) },
        "36-overview-midway" to { Active(MIDWAY, page = 1) }
    )

    /** The overview further down, one drag at a time: what the first screen of a list never shows. */
    private val scrolledOverview = (1..6).map { drags -> "36-overview-midway-scrolled-$drags" to drags }

    @Composable
    private fun Active(
        snapshot: WorkoutSnapshot,
        queued: Int = 0,
        pairingRequired: Boolean = false,
        page: Int = 0,
        unit: String? = null,
        error: String? = null,
        notifications: Boolean = true,
        timerNow: Long = now
    ) {
        ActiveWorkoutScreen(
            snapshot = unit?.let { snapshot.copy(unit = it) } ?: snapshot,
            nowEpochMs = timerNow,
            queuedCount = queued,
            pairingRequired = pairingRequired,
            pairingCode = null,
            pairingChecking = false,
            busy = false,
            notificationsAllowed = notifications,
            message = null,
            error = error,
            onCompleteSet = { _, _, _, _ -> },
            onSetTimerChanged = { _, _ -> },
            onCountdownFinished = { _, _ -> false },
            onUndoLastSet = {},
            onExtendRest = {},
            onShortenRest = {},
            onSkipRest = {},
            onPauseResume = {},
            onFinish = {},
            onSelectExercise = {},
            onRetrySync = {},
            onStartPairing = {},
            onDisconnect = {},
            onEnableNotifications = {},
            initialPage = page
        )
    }
}
