package com.workoutapp.wear.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.ui.theme.Palette
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The overview is left and come back to all workout long, so it stays where the lifter left it. */
@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w227dp-h227dp-round-watch")
class OverviewScrollTest {
    @get:Rule
    val rule = createComposeRule()

    private val midway = FakeWorkouts.snapshot(session = FakeWorkouts.midway, activeExerciseId = "incline")
    private val loggedSet = FakeWorkouts.midway.exercises[1].sets[0].id
    private var shown by mutableStateOf(midway)

    @Test
    fun `the overview keeps its place over a visit to the set page`() {
        show(midway)
        scrollTo(ROW)
        val left = rowTop(ROW)

        drag(dx = 0.8f)
        rule.onNodeWithText("Log set").assertExists()
        drag(dx = -0.8f)

        assertEquals(left, rowTop(ROW), 2f)
    }

    @Test
    fun `the foot of a long overview is kept too`() {
        show(midway)
        scrollTo(LAST)
        val left = rowTop(LAST)

        drag(dx = 0.8f)
        // A clock tick and a sync arriving while the set page is open.
        shown = midway.copy(session = midway.session.copy(revision = 8))
        rule.mainClock.advanceTimeBy(20_000)
        rule.waitForIdle()
        drag(dx = -0.8f)

        assertEquals(left, rowTop(LAST), 2f)
    }

    @Test
    fun `a set logged meanwhile does not move the list under the lifter`() {
        show(midway)
        scrollTo(ROW)
        val left = rowTop(ROW)

        drag(dx = 0.8f)
        // The undo row appears above the place the list was left at.
        shown = midway.copy(lastLoggedSetId = loggedSet)
        rule.waitForIdle()
        drag(dx = -0.8f)

        assertEquals(left, rowTop(ROW), 2f)
    }

    @Test
    fun `an overview left at the top shows the undo row of a set logged meanwhile`() {
        show(midway)
        drag(dx = 0.8f)
        shown = midway.copy(lastLoggedSetId = loggedSet)
        rule.waitForIdle()
        drag(dx = -0.8f)

        val afterLogging = rowTop("32:15")
        drag(dy = 0.6f)
        assertEquals("already at the top", rowTop("32:15"), afterLogging, 1f)
        rule.onNodeWithText("Undo last set", useUnmergedTree = true).assertExists()
    }

    /** Down the list until the row is well clear of the bottom of the face. */
    private fun scrollTo(text: String) {
        repeat(12) {
            val node = rule.onAllNodes(named(text), useUnmergedTree = true).fetchSemanticsNodes().firstOrNull()
            if (node != null && node.positionInRoot.y < rule.onRoot().fetchSemanticsNode().size.height * 0.6f) return
            drag(dy = -0.3f)
        }
        error("$text never came into view")
    }

    /** A pill says its name as a description, the other rows as text. */
    private fun named(text: String) = hasText(text) or hasContentDescription(text)

    private fun rowTop(text: String): Float = rule.onAllNodes(named(text), useUnmergedTree = true).onFirst().fetchSemanticsNode().positionInRoot.y

    /** Moves the finger by a share of the face, slowly enough that nothing is flung. */
    private fun drag(dx: Float = 0f, dy: Float = 0f) {
        rule.onRoot().performTouchInput {
            swipe(
                start = center.copy(x = width * (0.5f - dx / 2), y = height * (0.5f - dy / 2)),
                end = center.copy(x = width * (0.5f + dx / 2), y = height * (0.5f + dy / 2)),
                durationMillis = 600
            )
        }
        rule.waitForIdle()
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
                            initialPage = 1
                        )
                    }
                }
            }
        }
        rule.waitForIdle()
    }
}

private const val LAST = "Pause workout"
private const val ROW = "Bodyweight Dips"
