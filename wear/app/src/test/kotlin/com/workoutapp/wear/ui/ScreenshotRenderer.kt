package com.workoutapp.wear.ui

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.ui.theme.Palette
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import java.io.File
import java.time.Duration
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.shadows.ShadowDialog

/** A watch form factor as Robolectric resource qualifiers. */
data class WatchDevice(val id: String, val qualifiers: String, val fontScale: Float = 1f, val boldText: Boolean = false)

val WATCH_DEVICES = listOf(
    WatchDevice("small-round", "w192dp-h192dp-round-watch-xhdpi"),
    WatchDevice("large-round", "w227dp-h227dp-round-watch-xhdpi"),
    // 480 px faces such as the Xiaomi Watch 5.
    WatchDevice("extra-large-round", "w240dp-h240dp-round-watch-xhdpi"),
    WatchDevice("square", "w180dp-h180dp-notround-watch-xhdpi"),
    // Accessibility text size on the smallest face: values and actions must stay legible and on screen.
    WatchDevice("small-round-large-text", "w192dp-h192dp-round-watch-xhdpi", fontScale = 1.3f),
    // The system's bold text setting. A watch's own font also draws our semibold wider than the plain renderer does.
    WatchDevice("small-round-bold-text", "w192dp-h192dp-round-watch-xhdpi", boldText = true),
    WatchDevice("square-large-text", "w180dp-h180dp-notround-watch-xhdpi", fontScale = 1.3f),
    // Not a real watch: a tall canvas that shows every list item at once for layout review.
    WatchDevice("tall-review", "w192dp-h560dp-notround-watch-xhdpi")
)

/**
 * Renders one screen through a real activity and view hierarchy, including any open dialog window,
 * and writes a PNG. Round screens are masked to the physical circle so anything drawn past the
 * bezel is visibly lost, exactly as it would be on the watch.
 */
fun renderScreen(device: WatchDevice, name: String, settleMs: Long = 2_000, interact: (View) -> Unit = {}, content: @Composable () -> Unit): File {
    RuntimeEnvironment.setQualifiers(device.qualifiers)
    RuntimeEnvironment.setFontScale(device.fontScale)
    val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    val activity = controller.get()
    // Set either way: the configuration outlives the activity, so the next watch would inherit bold text.
    activity.resources.configuration.fontWeightAdjustment = if (device.boldText) BOLD_TEXT_ADJUSTMENT else 0
    activity.setContent {
        WearWorkoutTheme {
            AppScaffold { Box(Modifier.fillMaxSize().background(Palette.Background)) { content() } }
        }
    }
    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(settleMs))
    val root = activity.window.decorView
    interact(root)
    val bitmap = Bitmap.createBitmap(root.width, root.height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    root.draw(canvas)
    ShadowDialog.getLatestDialog()?.takeIf { it.isShowing }?.window?.decorView?.draw(canvas)
    check(drawnFraction(bitmap) >= MIN_DRAWN_FRACTION) { "$name drew almost nothing on ${device.id}" }
    if (activity.resources.configuration.isScreenRound) maskToCircle(canvas, bitmap.width, bitmap.height)
    val directory = File(System.getProperty("wear.shots.dir") ?: "build/wear-shots", device.id)
    directory.mkdirs()
    val file = File(directory, "$name.png")
    file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    ShadowDialog.getLatestDialog()?.dismiss()
    controller.pause().stop().destroy()
    return file
}

/** Drags a finger across the face by a share of its size, slowly enough that the list stops where it is left. */
fun dragBy(root: View, dx: Float = 0f, dy: Float = 0f) {
    val down = SystemClock.uptimeMillis()
    val startX = root.width * (0.5f - dx / 2)
    val startY = root.height * (0.5f - dy / 2)
    fun send(action: Int, share: Float) {
        MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, startX + root.width * dx * share, startY + root.height * dy * share, 0)
            .also(root::dispatchTouchEvent).recycle()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(24))
    }
    send(MotionEvent.ACTION_DOWN, 0f)
    repeat(DRAG_STEPS) { send(MotionEvent.ACTION_MOVE, (it + 1f) / DRAG_STEPS) }
    repeat(3) { send(MotionEvent.ACTION_MOVE, 1f) }
    send(MotionEvent.ACTION_UP, 1f)
    shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1_500))
}

private const val DRAG_STEPS = 12
internal const val BOLD_TEXT_ADJUSTMENT = 300

/** Share of pixels that differ from the screen background, so a screen that fails to draw is caught. */
private fun drawnFraction(bitmap: Bitmap): Double {
    val pixels = IntArray(bitmap.width * bitmap.height)
    bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
    val background = Palette.Background.toArgb()
    return pixels.count { it != background }.toDouble() / pixels.size
}

private fun maskToCircle(canvas: Canvas, width: Int, height: Int) {
    val outside = Path().apply {
        fillType = Path.FillType.INVERSE_WINDING
        addCircle(width / 2f, height / 2f, width / 2f, Path.Direction.CW)
    }
    canvas.drawPath(outside, Paint().apply { color = BEZEL; isAntiAlias = true })
}

private const val BEZEL = 0xFF2A2E36.toInt()
// Even the sparsest screen (a title and one button) covers more than this.
private const val MIN_DRAWN_FRACTION = 0.005
