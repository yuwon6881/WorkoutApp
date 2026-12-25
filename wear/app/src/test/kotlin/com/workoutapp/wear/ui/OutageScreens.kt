package com.workoutapp.wear.ui

import androidx.compose.runtime.Composable
import com.workoutapp.wear.data.FailureText
import com.workoutapp.wear.data.NextWorkout
import com.workoutapp.wear.data.UpNext
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.ui.FakeWorkouts.now
import com.workoutapp.wear.ui.FakeWorkouts.snapshot

/**
 * Every screen as it stands while WorkoutApp cannot be reached, with what the app passes to it then.
 * Drawn by [WearScreenshotTest], because only the first test in a JVM gets a running frame clock.
 */
internal object OutageScreens {
    private val UPPER = UpNext(NextWorkout("t1", "Upper A", 3, 6))

    fun all(): List<Pair<String, @Composable () -> Unit>> = listOf(
        "51-offline-set" to { Active(snapshot()) },
        "52-offline-set-queued" to { Active(snapshot(), queued = 3) },
        "52b-offline-set-technique" to { Active(snapshot(activeExerciseId = "dropset"), queued = 3) },
        "52c-offline-set-paused" to { Active(snapshot(session = FakeWorkouts.paused, pausedRestRemainingMs = 45_000), queued = 3) },
        "52d-offline-all-logged" to { Active(snapshot(session = FakeWorkouts.allDone), queued = 3) },
        "54-offline-overview-queued" to { Active(snapshot(), queued = 3, page = 1) },
        "55-offline-finish-pending" to { FinishPending() },
        "55b-offline-finish-pending-tapped" to { FinishPending(message = FailureText.OFFLINE) },
        "56-offline-next-workout" to { Idle(UPPER) },
        "56c-offline-start-tapped" to { Idle(UPPER, message = FailureText.OFFLINE) },
        "56d-offline-next-workout-long-name" to { Idle(UpNext(NextWorkout("t1", "Lower Body Hypertrophy (Quad Focus)", 12, 11))) },
        "57-offline-nothing-known" to { Idle(null) },
        "57c-offline-tried-again" to { Idle(null, message = FailureText.OFFLINE) },
        "57d-refused-nothing-known" to { NoWorkoutScreen(null, false, null, "Too many requests. Wait a moment.", false, {}, {}, {}) },
        "58-offline-pairing" to { PairingScreen(null, null, now, false, FailureText.OFFLINE, null) {} },
        "58b-offline-pairing-code" to { PairingScreen("K7QM2XRP", "2026-09-25T10:36:47Z", now, false, null, null, offline = true) {} },
        "59-queued-online" to { Active(snapshot(), queued = 1, offline = false) },
        "59b-queued-online-overview" to { Active(snapshot(), queued = 1, page = 1, offline = false) }
    )

    @Composable
    private fun Idle(upNext: UpNext?, message: String? = null) = NoWorkoutScreen(upNext, false, message, null, true, {}, {}, {})

    @Composable
    private fun FinishPending(message: String? = null) =
        FinishPendingScreen(3, false, null, false, false, message, null, true, {}, {}, {})

    @Composable
    fun Active(
        snapshot: WorkoutSnapshot = snapshot(),
        queued: Int = 0,
        page: Int = 0,
        offline: Boolean = true,
        pairingRequired: Boolean = false
    ) {
        ActiveWorkoutScreen(
            snapshot = snapshot,
            nowEpochMs = now,
            queuedCount = queued,
            pairingRequired = pairingRequired,
            pairingCode = null,
            pairingChecking = false,
            busy = false,
            notificationsAllowed = true,
            offline = offline,
            message = null,
            error = null,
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
