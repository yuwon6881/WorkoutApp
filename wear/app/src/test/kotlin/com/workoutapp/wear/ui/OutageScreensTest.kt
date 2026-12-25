package com.workoutapp.wear.ui

import androidx.compose.runtime.Composable
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.data.NextWorkout
import com.workoutapp.wear.data.UpNext
import com.workoutapp.wear.ui.FakeWorkouts.snapshot
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** An outage gets one quiet sign on each screen, and never takes away what the lifter came to read. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w227dp-h227dp-round-watch")
class OutageScreensTest {
    @get:Rule
    val rule = createComposeRule()

    private val target = targetLine(activeSetModel(snapshot()))!!

    @Test
    fun `the set keeps its target offline and the mark speaks for what is queued`() {
        show { OutageScreens.Active(queued = 3, offline = true) }

        assertShown(target)
        assertShown("Offline · 3 to sync. Changes are saved on this watch and sync by themselves")
        assertEquals(0, count(hasText("to sync", substring = true)))
    }

    @Test
    fun `a set on its way to WorkoutApp says nothing on the set page`() {
        show { OutageScreens.Active(queued = 1, offline = false) }

        assertShown(target)
        assertEquals(0, count(hasText("to sync", substring = true) or hasContentDescription("to sync", substring = true)))
    }

    @Test
    fun `a watch that must be paired again still says so in words`() {
        show { OutageScreens.Active(queued = 1, offline = false, pairingRequired = true) }

        assertShown("Not paired")
    }

    @Test
    fun `the overview offers Sync now only while WorkoutApp can be reached`() {
        show { OutageScreens.Active(queued = 3, offline = true, page = 1) }
        assertShown("Offline · 3 to sync")
        assertEquals(0, count(named("Sync now")))
    }

    @Test
    fun `a queue stuck behind a reachable WorkoutApp keeps its Sync now`() {
        show { OutageScreens.Active(queued = 3, offline = false, page = 1) }
        assertShown("3 to sync")
        assertShown("Sync now")
    }

    @Test
    fun `offline never claims there is no workout`() {
        show { NoWorkoutScreen(null, false, null, null, true, {}, {}, {}) }

        assertShown("Offline")
        assertShown("Try to reach WorkoutApp again")
        assertEquals(0, count(hasText("No workout")))
    }

    @Test
    fun `a next workout already known is still offered offline`() {
        show { NoWorkoutScreen(UpNext(NextWorkout("t1", "Upper A", 3, 6)), false, null, null, true, {}, {}, {}) }

        assertShown("Offline")
        assertShown("Upper A")
        assertShown("Week 3 · 6 exercises")
        assertShown("Start Upper A")
        assertEquals(0, count(hasText("Up next")))
    }

    @Test
    fun `a finish waiting offline is said to be saved`() {
        show { FinishPendingScreen(3, false, null, false, false, null, null, true, {}, {}, {}) }

        assertShown("Workout finished")
        assertShown("Saved here, syncs by itself")
        assertShown("Sync now")
        assertEquals(0, count(hasText("3 to sync")))
    }

    private fun named(text: String): SemanticsMatcher = hasText(text) or hasContentDescription(text)

    private fun count(matcher: SemanticsMatcher) = rule.onAllNodes(matcher, useUnmergedTree = true).fetchSemanticsNodes().size

    /** On screen with some width: a line that found no room keeps its spoken words but is laid out as nothing. */
    private fun assertShown(text: String) = assertTrue(
        "\"$text\" on screen",
        rule.onAllNodes(named(text), useUnmergedTree = true).fetchSemanticsNodes().any { it.size.width > 0 }
    )

    private fun show(content: @Composable () -> Unit) {
        rule.setContent { WearWorkoutTheme { AppScaffold { content() } } }
        rule.waitForIdle()
    }
}
