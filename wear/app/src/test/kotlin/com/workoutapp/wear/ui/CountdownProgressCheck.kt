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
 * The rest ring (round) and bar (square) drawn through a whole rest. Called from the one test that renders
 * screens, because only the first Compose test in a process runs its animations.
 */
fun assertCountdownMoves() {
    drainsAndAnswers("w240dp-h240dp-round-watch-xhdpi") { x, y, size ->
        // The bezel only: Skip is drawn in the same colour further in.
        val dx = x - size / 2f
        val dy = y - size / 2f
        kotlin.math.sqrt(dx * dx + dy * dy) > size / 2f - 14 && y < size * 0.8f
    }
    drainsAndAnswers("w180dp-h180dp-notround-watch-xhdpi") { _, y, size -> y < size * 0.5f }
}

private fun drainsAndAnswers(qualifiers: String, counts: (x: Int, y: Int, size: Int) -> Boolean) {
    RuntimeEnvironment.setQualifiers(qualifiers)
    val start = 1_800_000_000_000L
    var now by mutableLongStateOf(start)
    var endsAt by mutableLongStateOf(start + 90_000)
    var duration by mutableStateOf<Long?>(90_000L)
    val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    val activity = controller.get()
    activity.setContent {
        WearWorkoutTheme { AppScaffold { RestPage(endsAt, duration, "g", now, null, false, {}, {}, {}) } }
    }
    fun drawn(): Int {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(900))
        val root = activity.window.decorView
        val bitmap = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
        root.draw(Canvas(bitmap))
        val iris = Palette.Accent.toArgb()
        return (0 until bitmap.height).sumOf { y -> (0 until bitmap.width).count { x -> counts(x, y, bitmap.width) && bitmap.getPixel(x, y) == iris } }
    }
    val full = drawn()
    assertTrue("nothing drawn", full > 0)
    repeat(30) { now += 1_000; shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1_000)) }
    val afterThirty = drawn()
    assertEquals("60 of 90 seconds left", 0.67, afterThirty.toDouble() / full, 0.08)
    endsAt -= 30_000
    val afterMinus = drawn()
    assertEquals("30 of 90 seconds left", 0.33, afterMinus.toDouble() / full, 0.08)
    // As the repository does it: the time and the length both grow.
    endsAt += 30_000
    duration = 120_000
    assertEquals("60 of 120 seconds left", 0.5, drawn().toDouble() / full, 0.08)
    controller.pause().stop().destroy()
}
