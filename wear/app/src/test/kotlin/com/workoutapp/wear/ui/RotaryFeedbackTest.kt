package com.workoutapp.wear.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The editor's crown plays what Wear Compose's lists play on each watch, never a generic clock tick. */
class RotaryFeedbackTest {
    private fun watch(sdk: Int, manufacturer: String = "Google", model: String = "Pixel Watch", mr: Int? = null, sdkEffects: RotaryEffects? = null) =
        WatchFamily(sdk, manufacturer, model, mr, sdkEffects)

    @Test
    fun theWearSdkNamesItsOwnEffectsFirst() {
        val own = RotaryEffects(tick = 7, limit = 8)
        assertEquals(own, rotaryEffectsFor(watch(34, "samsung", "SM-R960", sdkEffects = own)))
    }

    @Test
    fun aGalaxyWatchUsesSamsungsCrownEffects() {
        assertEquals(RotaryEffects(101, 50107), rotaryEffectsFor(watch(33, "samsung", "SM-R930")))
        assertEquals("A Samsung phone is not a Galaxy Watch", RotaryEffects(18, 20), rotaryEffectsFor(watch(33, "samsung", "SM-S918B")))
    }

    @Test
    fun wearOs4AndThreePointFiveHaveTheirOwn() {
        assertEquals(RotaryEffects(18, 20), rotaryEffectsFor(watch(33)))
        assertEquals(RotaryEffects(10002, 10003), rotaryEffectsFor(watch(30, mr = 5)))
        assertNull("Older Wear OS 3 plays nothing, as the list does", rotaryEffectsFor(watch(30, mr = 4)))
    }
}
