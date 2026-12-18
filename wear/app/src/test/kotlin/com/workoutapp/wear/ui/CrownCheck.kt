package com.workoutapp.wear.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.hapticfeedback.HapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment

/**
 * Turns a real crown over the value editors and counts what the wrist feels. Called from the one test that
 * renders screens, because only the first Compose test in a process runs its animations.
 */
fun assertCrownTicksOncePerChange(workout: @Composable () -> Unit) {
    RuntimeEnvironment.setQualifiers("w227dp-h227dp-round-watch-xhdpi")
    RuntimeEnvironment.setFontScale(1f)
    editorTicksOnlyForChanges()
    editorKeepsCrownAndTaps(workout)
}

private fun editorTicksOnlyForChanges() {
    var value by mutableIntStateOf(8)
    Wrist {
        ValueAdjuster("Reps", "$value", "reps", canDecrease = value > 1, canIncrease = value < 10, onDone = {},
            onStep = { up -> value.let { before -> value = (before + if (up) 1 else -1).coerceIn(1, 10); value != before } })
    }.use { wrist ->
        wrist.turn(1f)
        assertEquals(9 to 1, value to wrist.crownTicks)
        wrist.turn(1f)
        assertEquals(10 to 2, value to wrist.crownTicks)
        repeat(5) { wrist.turn(1f) }
        assertEquals("Turning past the end ticks no more", 10 to 2, value to wrist.crownTicks)
        assertEquals("It bumps the end once", 1, wrist.crownLimits)
        wrist.turn(-1f)
        assertEquals("Turning back answers at once", 9 to 3, value to wrist.crownTicks)
        wrist.turn(-4f)
        assertEquals("One fast turn is one tick", 5 to 4, value to wrist.crownTicks)
        repeat(4) { wrist.turn(-0.25f) }
        assertEquals("A slow turn ticks when the value moves", 4 to 5, value to wrist.crownTicks)
        // Both within one frame, before the screen has been drawn again at its new limit.
        wrist.turn(5f, settleMs = 0)
        wrist.turn(5f, settleMs = 60)
        assertEquals(10 to 6, value to wrist.crownTicks)
        repeat(3) { wrist.turn(1f) }
        assertEquals("Meeting the end again after moving bumps again", 2, wrist.crownLimits)
        assertEquals("The crown never also plays a touch tick", 0, wrist.ticks)
    }
}

private fun editorKeepsCrownAndTaps(workout: @Composable () -> Unit) {
    Wrist(workout).use { wrist ->
        val tile = wrist.described().first { it.second.startsWith("reps ") }
        wrist.tap(tile.first.boundsInWindow.center)
        assertTrue("The editor opened", wrist.described().any { it.second == "Increase Reps" })
        val before = wrist.ticks
        val crownBefore = wrist.crownTicks
        wrist.turn(1f)
        assertEquals("The crown is the editor's alone", crownBefore + 1, wrist.crownTicks)
        // Everywhere but on the editor's own controls: the tiles and Log are still there underneath.
        wrist.redraw()
        val controls = wrist.described().filter { it.second in setOf("Increase Reps", "Decrease Reps", "Done") }.map { it.first.boundsInWindow.inflate(12f) }
        assertTrue("The controls are in place", controls.size == 3 && controls.all { it.width > 40 })
        for (row in 2..8) for (column in 1..9) {
            val at = Offset(wrist.width * column / 10f, wrist.width * row / 10f)
            if (controls.any { it.contains(at) }) continue
            wrist.tap(at)
            assertTrue("A tap at $at reached the page behind", wrist.described().any { it.second == "Increase Reps" } && wrist.ticks == before)
        }
        wrist.turn(1f)
        assertEquals("It still has the crown", crownBefore + 2, wrist.crownTicks)
        assertEquals("Crown turns play no touch tick", before, wrist.ticks)
    }
}

/** A watch screen with a crown and a wrist that counts ticks. */
private class Wrist(content: @Composable () -> Unit) : AutoCloseable {
    var ticks = 0
        private set
    private val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    private val activity = controller.get()
    var crownTicks = 0
        private set
    var crownLimits = 0
        private set
    private val counter = object : HapticFeedback {
        override fun performHapticFeedback(hapticFeedbackType: HapticFeedbackType) { ticks++ }
    }
    private val crown = object : RotaryFeedback {
        override fun step(inputDeviceId: Int) { crownTicks++ }
        override fun limit(inputDeviceId: Int, isStart: Boolean) { crownLimits++ }
    }
    private val root: View get() = activity.window.decorView
    val width get() = root.width

    init {
        activity.setContent {
            CompositionLocalProvider(LocalHapticFeedback provides counter, LocalRotaryFeedback provides crown) { WearWorkoutTheme { AppScaffold { content() } } }
        }
        settle()
        root.requestFocus()
        settle()
    }

    /** [steps] of the editor's 36 dp, up for a positive turn. */
    fun turn(steps: Float, settleMs: Long = 120) {
        val pixels = steps * 36.5f * activity.resources.displayMetrics.density
        val coords = MotionEvent.PointerCoords().apply {
            setAxisValue(MotionEvent.AXIS_SCROLL, -pixels / ViewConfiguration.get(activity).scaledVerticalScrollFactor)
        }
        val at = SystemClock.uptimeMillis()
        MotionEvent.obtain(at, at, MotionEvent.ACTION_SCROLL, 1, arrayOf(MotionEvent.PointerProperties().apply { id = 0 }), arrayOf(coords),
            0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_ROTARY_ENCODER, 0).also(root::dispatchGenericMotionEvent).recycle()
        if (settleMs > 0) settle(settleMs)
    }

    /** Places everything again, for the bounds read next. */
    fun redraw() { root.draw(Canvas(Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888))); settle() }

    fun tap(at: Offset) {
        val down = SystemClock.uptimeMillis()
        listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP).forEach { action ->
            MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, at.x, at.y, 0).also(root::dispatchTouchEvent).recycle()
            settle(40)
        }
        settle(300)
    }

    fun described(): List<Pair<SemanticsNode, String>> = requireNotNull<RootForTest>(findCompose(root)) { "no Compose view" }
        .semanticsOwner.getAllSemanticsNodes(mergingEnabled = true)
        .mapNotNull { node -> node.config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString()?.let { node to it } }

    override fun close() { controller.pause().stop().destroy() }
}
