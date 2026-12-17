package com.workoutapp.wear.ui

import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.node.RootForTest
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import java.time.Duration
import kotlin.math.hypot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf

private val KEYS = (0..9).map(Int::toString) + listOf("Delete", "Decimal point")
private const val DONE = "Use this weight"

/**
 * Taps the weight keypad with real touches at the middle and near each corner of every key, so a key that
 * is clipped by the bezel, covered by Done or overlapped by a neighbour fails. Called from the one test
 * that renders screens, because only the first Compose test in a process runs its animations.
 */
fun assertKeypadTakesEveryTap(device: WatchDevice) {
    RuntimeEnvironment.setQualifiers(device.qualifiers)
    RuntimeEnvironment.setFontScale(device.fontScale)
    var used: Double? = null
    val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    val activity = controller.get()
    activity.setContent { WearWorkoutTheme { AppScaffold { LoadKeypad("Load", null, "kg", { used = it }, {}) } } }
    settle()
    val root = activity.window.decorView
    val compose = requireNotNull(findCompose(root)) { "no Compose view" }
    val density = activity.resources.displayMetrics.density
    val round = activity.resources.configuration.isScreenRound

    fun nodes() = compose.semanticsOwner.getAllSemanticsNodes(mergingEnabled = true)
    fun described(text: String) = nodes().single { it.description() == text && it.config.getOrNull(SemanticsActions.OnClick) != null }
    fun shown() = nodes().mapNotNull { it.description() }.single { it.startsWith("Load") }
    fun tap(at: Offset) {
        val down = SystemClock.uptimeMillis()
        listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP).forEach { action ->
            MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, at.x, at.y, 0).also(root::dispatchTouchEvent).recycle()
            settle(40)
        }
        settle(120)
    }
    fun onFace(at: Offset): Boolean = if (round) hypot(at.x - root.width / 2f, at.y - root.height / 2f) <= root.width / 2f
        else at.x >= 0 && at.y >= 0 && at.x <= root.width && at.y <= root.height

    val cells = KEYS.associateWith { described(it).boundsInWindow }
    cells.forEach { (key, cell) ->
        val label = "$key on ${device.id}"
        assertTrue("$label is only ${cell.width / density} x ${cell.height / density} dp", minOf(cell.width, cell.height) / density >= 30f)
        cells.filterKeys { it != key }.forEach { (other, bounds) -> assertFalse("$label overlaps $other", cell.deflate(0.5f).overlaps(bounds.deflate(0.5f))) }
        points(cell, 5 * density).forEach { at -> assertTrue("$label runs off the face at $at", onFace(at)) }
    }
    cells.forEach { (key, cell) ->
        points(cell, 5 * density).forEach { at ->
            val clear = { while (shown() != "Load, not recorded") tap(cells.getValue("Delete").center) }
            clear()
            if (key == "Delete") tap(cells.getValue("5").center)
            tap(at)
            val expected = when (key) { "Delete" -> "Load, not recorded"; "Decimal point" -> "Load 0. kg"; else -> "Load $key kg" }
            assertEquals("$key tapped at $at on ${device.id}", expected, shown())
        }
    }
    while (shown() != "Load, not recorded") tap(cells.getValue("Delete").center)
    tap(cells.getValue("7").center)
    tap(described(DONE).boundsInWindow.center)
    assertEquals("Done on ${device.id}", 7.0, used!!, 0.0)
    controller.pause().stop().destroy()
}

/** The middle, then a point [inset] px inside each corner. */
private fun points(cell: Rect, inset: Float) = cell.deflate(inset).let { listOf(cell.center, it.topLeft, it.topRight, it.bottomLeft, it.bottomRight) }

private fun SemanticsNode.description(): String? = config.getOrNull(SemanticsProperties.ContentDescription)?.joinToString()

internal fun settle(ms: Long = 1_000) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

internal fun findCompose(view: View): RootForTest? = view as? RootForTest
    ?: (view as? ViewGroup)?.let { group -> (0 until group.childCount).firstNotNullOfOrNull { findCompose(group.getChildAt(it)) } }
