package com.workoutapp.wear.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onFirst
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.data.SetTimerSnapshot
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.ui.theme.Palette
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A live second counts whenever its page can be seen. A watch can bring the app back visible but not resumed:
 * the countdown then drew the right second once and stood still until the crown was pressed.
 *
 * The page counts on the real clock, so a second here is a real one. Times run past an hour to be told apart
 * from the time of day.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w227dp-h227dp-round-watch")
class LiveClockTest {
    @get:Rule
    val rule = createComposeRule()

    private class Screen : LifecycleOwner {
        override val lifecycle = LifecycleRegistry(this)
    }

    private val screen = Screen()
    private val opened = System.currentTimeMillis()
    private var dimmed by mutableStateOf(false)

    private val resting = FakeWorkouts.snapshot(restEndsAtEpochMs = opened + 3_754_500)
    private val holding = FakeWorkouts.snapshot(
        activeExerciseId = "plank",
        setTimers = mapOf("plank-0" to SetTimerSnapshot(startedAt = opened - 10_500, targetSeconds = 7_200))
    )
    private val training = FakeWorkouts.snapshot(
        session = FakeWorkouts.session.copy(startedAt = Instant.ofEpochMilli(opened - 3_700_500).toString())
    )

    @Test
    fun `a rest counts down on a screen that is visible but not resumed`() {
        show(resting, Lifecycle.State.STARTED)
        val first = shownSeconds()
        letASecondPass()
        val second = shownSeconds()
        assertTrue("stood still at $first", second < first)
        letASecondPass()
        assertTrue("stopped after one second at $second", shownSeconds() < second)
    }

    @Test
    fun `a timed hold counts down there too`() {
        show(holding, Lifecycle.State.STARTED)
        val first = shownSeconds()
        letASecondPass()
        assertTrue("stood still at $first", shownSeconds() < first)
    }

    @Test
    fun `so does the workout's own time on the overview`() {
        show(training, Lifecycle.State.STARTED, page = OVERVIEW)
        val first = shownSeconds()
        letASecondPass()
        assertTrue("stood still at $first", shownSeconds() > first)
    }

    @Test
    fun `a rest stands still while the screen is off and counts on after each wake`() {
        show(resting, Lifecycle.State.RESUMED)
        repeat(2) {
            screenIs(Lifecycle.State.CREATED)
            val asleep = shownSeconds()
            letASecondPass()
            assertEquals("ticked with the screen off", asleep, shownSeconds())

            screenIs(Lifecycle.State.STARTED)
            val woken = shownSeconds()
            assertTrue("woke to the old time $asleep", woken < asleep)
            letASecondPass()
            assertTrue("stood still at $woken after waking", shownSeconds() < woken)
        }
    }

    @Test
    fun `a dimmed screen does not tick and counts on once it lights up`() {
        show(resting, Lifecycle.State.STARTED)
        dimmed = true
        rule.waitForIdle()
        val underneath = shownSeconds()
        letASecondPass()
        assertEquals("ticked while dimmed", underneath, shownSeconds())

        dimmed = false
        rule.waitForIdle()
        val woken = shownSeconds()
        assertTrue("woke to the old time $underneath", woken < underneath)
        letASecondPass()
        assertTrue("stood still at $woken after waking", shownSeconds() < woken)
    }

    @Test
    fun `a paused workout's time stands still`() {
        val paused = training.copy(session = training.session.copy(pausedAt = Instant.ofEpochMilli(opened).toString()))
        show(paused, Lifecycle.State.RESUMED, page = OVERVIEW)
        val held = shownSeconds()
        letASecondPass()
        assertEquals(held, shownSeconds())
    }

    private fun screenIs(state: Lifecycle.State) {
        rule.runOnIdle { screen.lifecycle.currentState = state }
        rule.waitForIdle()
    }

    private fun letASecondPass() {
        Thread.sleep(JUST_OVER_A_SECOND_MS)
        rule.mainClock.advanceTimeBy(JUST_OVER_A_SECOND_MS)
        rule.waitForIdle()
    }

    /** The one time on the page that is written with hours. */
    private fun shownSeconds(): Long {
        val node = rule.onAllNodes(SemanticsMatcher("shows a time with hours") { timeOn(it) != null }, useUnmergedTree = true)
            .onFirst().fetchSemanticsNode()
        val (hours, minutes, seconds) = timeOn(node)!!.destructured
        return hours.toLong() * 3_600 + minutes.toLong() * 60 + seconds.toLong()
    }

    private fun timeOn(node: SemanticsNode): MatchResult? =
        (node.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } +
            node.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()).firstNotNullOfOrNull { TIME.find(it) }

    private fun show(snapshot: WorkoutSnapshot, state: Lifecycle.State, page: Int = 0) {
        screen.lifecycle.currentState = state
        rule.setContent {
            CompositionLocalProvider(LocalLifecycleOwner provides screen) {
                WearWorkoutTheme {
                    AppScaffold {
                        Box(Modifier.fillMaxSize().background(Palette.Background)) {
                            ActiveWorkoutScreen(
                                snapshot = snapshot,
                                nowEpochMs = opened,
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
                                initialPage = page,
                                liveClock = !dimmed
                            )
                        }
                    }
                }
            }
        }
        rule.waitForIdle()
    }

    private companion object {
        const val OVERVIEW = 1
        const val JUST_OVER_A_SECOND_MS = 1_100L
        val TIME = Regex("""(\d+):(\d\d):(\d\d)""")
    }
}
