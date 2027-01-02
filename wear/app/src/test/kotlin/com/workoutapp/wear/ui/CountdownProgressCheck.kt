package com.workoutapp.wear.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.toArgb
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.ui.theme.Palette
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import java.time.Duration
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

/**
 * The rest page's draining face through a whole rest. Called from the one test that renders
 * screens, because only the first Compose test in a process runs its animations.
 */
fun assertCountdownMoves() {
    drainsAndAnswers("w240dp-h240dp-round-watch-xhdpi")
    drainsAndAnswers("w180dp-h180dp-notround-watch-xhdpi")
}

/** Counts the fill in a strip down the left edge, clear of the words, the buttons and the clock. */
private fun drainsAndAnswers(qualifiers: String) {
    RuntimeEnvironment.setQualifiers(qualifiers)
    val start = 1_800_000_000_000L
    var now by mutableLongStateOf(start)
    var endsAt by mutableLongStateOf(start + 90_000)
    var duration by mutableStateOf<Long?>(90_000L)
    val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    val activity = controller.get()
    activity.setContent {
        WearWorkoutTheme { AppScaffold { RestPage(endsAt, duration, "g", { now }, null, false, {}, {}, {}) } }
    }
    fun drawn(): Int {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(900))
        val root = activity.window.decorView
        val bitmap = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(bitmap))
        val iris = Palette.Accent.toArgb()
        return (0 until bitmap.height).sumOf { y -> (0 until EDGE_STRIP_PX).count { x -> bitmap.getPixel(x, y) == iris } }
    }
    val full = drawn()
    assertTrue("nothing drawn", full > 0)
    repeat(30) { now += 1_000; shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1_000)) }
    val afterThirty = drawn()
    assertEquals("60 of 90 seconds left", 0.667, afterThirty.toDouble() / full, 0.02)
    endsAt -= 30_000
    val afterMinus = drawn()
    assertEquals("30 of 90 seconds left", 0.333, afterMinus.toDouble() / full, 0.02)
    // As the repository does it: putting the time back brings the bar back with it.
    endsAt += 30_000
    assertEquals("60 of 90 seconds left again", 0.667, drawn().toDouble() / full, 0.02)
    endsAt += 60_000
    duration = 120_000
    assertEquals("120 of 120 seconds left", 1.0, drawn().toDouble() / full, 0.02)
    // The screen was off for a while: the bar is where the clock is on the first look, not where it was left.
    controller.pause().stop()
    now += 90_000
    controller.start().resume()
    assertEquals("30 of 120 seconds left after the screen was off", 0.25, drawn().toDouble() / full, 0.02)
    now = endsAt - 1_000
    assertTrue("one second left", drawn().toDouble() / full < 0.02)
    now = endsAt
    assertEquals("empty at zero", 0, drawn())
    controller.pause().stop().destroy()
}

private const val EDGE_STRIP_PX = 4
