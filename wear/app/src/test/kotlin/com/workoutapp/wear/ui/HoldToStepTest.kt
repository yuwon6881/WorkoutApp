package com.workoutapp.wear.ui

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A tap is one step; holding keeps stepping, stops at the end, and lifting the finger adds nothing. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36], qualifiers = "w227dp-h227dp-round-watch")
class HoldToStepTest {
    @get:Rule
    val rule = createComposeRule()

    @Test
    fun `a tap steps once and a hold keeps stepping until the end`() {
        var value by mutableIntStateOf(5)
        rule.setContent {
            WearWorkoutTheme {
                AppScaffold {
                    ValueAdjuster(
                        "Load", "$value", "kg", canDecrease = value > 0, canIncrease = value < 12, onDone = {},
                        destination = { up -> (value + if (up) 1 else -1).takeIf { it in 0..12 }?.toString() },
                        onStep = { up -> value.let { before -> value = (before + if (up) 1 else -1).coerceIn(0, 12); value != before } }
                    )
                }
            }
        }
        rule.onNodeWithContentDescription("Increase Load to 6").performClick()
        rule.waitForIdle()
        assertEquals("A tap is one step", 6, value)

        rule.mainClock.autoAdvance = false
        rule.onNodeWithContentDescription("Decrease Load to 5").performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(300)
        assertEquals("Nothing moves before the hold counts", 6, value)
        rule.mainClock.advanceTimeBy(400)
        val held = value
        assertTrue("Holding steps more than once, was $held", held in 1..4)
        rule.onNodeWithContentDescription("Decrease Load to ${held - 1}").performTouchInput { up() }
        rule.mainClock.advanceTimeBy(600)
        assertEquals("Lifting the finger is not another step", held, value)

        rule.onNodeWithContentDescription("Increase Load to ${held + 1}").performTouchInput { down(center) }
        rule.mainClock.advanceTimeBy(4_000)
        assertEquals("A hold stops at the end", 12, value)
    }
}
