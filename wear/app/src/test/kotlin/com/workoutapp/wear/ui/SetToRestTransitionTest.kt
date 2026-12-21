package com.workoutapp.wear.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.data.SetPrescription
import com.workoutapp.wear.data.SetSuggestion
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSet
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.ui.theme.Palette
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * Logging a set that starts a rest must cross-fade straight from the logged set to the rest timer:
 * the fading-out set page must never switch to the next set mid-fade, and a fading-out rest page
 * must never flip into a duplicate set page.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w227dp-h227dp-round-watch")
class SetToRestTransitionTest {
    @get:Rule
    val rule = createComposeRule()

    private val warmupThenWorking = WorkoutExercise(
        id = "bench",
        name = "Barbell Bench Press",
        position = 0,
        prescription = listOf(
            SetPrescription(repMin = 8, repMax = 8, warmup = true),
            SetPrescription(repMin = 6, repMax = 8, rir = "2"),
            SetPrescription(repMin = 6, repMax = 8, rir = "2"),
            SetPrescription(repMin = 6, repMax = 8, rir = "2")
        ),
        sets = listOf(
            WorkoutSet(id = "w1", position = 0, weightKg = 40.0, reps = 8, done = false, warmup = true, resistanceMode = "bodyweight"),
            WorkoutSet(id = "s1", position = 1, weightKg = null, reps = null, done = false, suggestion = SetSuggestion(suggestedLoadKg = 80.0)),
            WorkoutSet(id = "s2", position = 2, weightKg = null, reps = null, done = false, suggestion = SetSuggestion(suggestedLoadKg = 80.0)),
            WorkoutSet(id = "s3", position = 3, weightKg = null, reps = null, done = false, suggestion = SetSuggestion(suggestedLoadKg = 80.0))
        ),
        restSeconds = 150
    )

    private val beforeLog = FakeWorkouts.snapshot(
        session = WorkoutSession(
            id = "session-warmup",
            name = "Push Day",
            startedAt = "2026-09-25T10:00:00Z",
            revision = 1,
            exercises = listOf(warmupThenWorking)
        ),
        activeExerciseId = "bench"
    )

    private val afterLogResting = beforeLog.copy(
        session = beforeLog.session.copy(
            revision = 2,
            exercises = listOf(
                warmupThenWorking.copy(
                    sets = warmupThenWorking.sets.map { if (it.id == "w1") it.copy(done = true) else it }
                )
            )
        ),
        restEndsAtEpochMs = FakeWorkouts.now + 150_000L,
        restDurationMs = 150_000L,
        restGeneration = "rest-1",
        lastLoggedSetId = "w1"
    )

    private val afterRestEnded = afterLogResting.copy(
        restEndsAtEpochMs = null,
        restDurationMs = null,
        restGeneration = null
    )

    private var shown by mutableStateOf(beforeLog)

    @Test
    fun `logging a warmup set that starts rest does not flash the next working set while fading out`() {
        show(beforeLog)
        rule.onNodeWithText("Warm-up").assertExists()
        rule.onNodeWithText("RIR").assertDoesNotExist()
        rule.onNodeWithText("Skip").assertDoesNotExist()

        rule.mainClock.autoAdvance = false
        shown = afterLogResting
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(50L)

        // Mid-fade: the outgoing set page still shows the logged warm-up, never the next working set.
        rule.onNodeWithText("Warm-up").assertExists()
        rule.onNodeWithText("RIR").assertDoesNotExist()
        rule.onNodeWithText("Skip").assertExists()

        rule.mainClock.advanceTimeBy(300L)
        rule.onNodeWithText("Warm-up").assertDoesNotExist()
        rule.onNodeWithText("RIR").assertDoesNotExist()
        rule.onNodeWithText("Skip").assertExists()
        rule.onNodeWithText("2:30").assertExists()
    }

    @Test
    fun `ending rest keeps the fading-out rest screen instead of drawing a second set page`() {
        show(afterLogResting)
        rule.onNodeWithText("Skip").assertExists()
        rule.onNodeWithText("Log set").assertDoesNotExist()

        rule.mainClock.autoAdvance = false
        shown = afterRestEnded
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(50L)

        // Mid-fade: one outgoing RestPage and one incoming SetPage, not two SetPages stacked.
        rule.onNodeWithText("Skip").assertExists()
        rule.onAllNodesWithText("Log set").assertCountEquals(1)

        rule.mainClock.advanceTimeBy(300L)
        rule.onNodeWithText("Skip").assertDoesNotExist()
        rule.onAllNodesWithText("Log set").assertCountEquals(1)
    }

    private fun show(snapshot: WorkoutSnapshot) {
        shown = snapshot
        rule.setContent {
            WearWorkoutTheme {
                AppScaffold {
                    Box(Modifier.fillMaxSize().background(Palette.Background)) {
                        ActiveWorkoutScreen(
                            snapshot = shown,
                            nowEpochMs = FakeWorkouts.now,
                            queuedCount = 0,
                            pairingRequired = false,
                            pairingCode = null,
                            pairingChecking = false,
                            busy = false,
                            notificationsAllowed = true,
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
                            initialPage = 0
                        )
                    }
                }
            }
        }
        rule.waitForIdle()
    }
}
