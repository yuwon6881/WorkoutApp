package com.workoutapp.wear.ui

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.Composable
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getAllSemanticsNodes
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.unit.toSize
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.data.SetSuggestion
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import kotlin.math.hypot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment

/** The line under the set's tiles as one watch drew it. */
private data class DrawnLine(val label: String, val figures: String, val bounds: Rect, val gap: Float, val onFace: Boolean)

/**
 * Last time's line on one watch, with its longest label and with loads up to the widest there is: the label
 * never stands without its figures, both stay on the face, and the longer label moves nothing. Called from the
 * one test that renders screens, because only the first Compose test in a process runs its animations.
 */
fun assertLastTimeLineFits(device: WatchDevice, screen: @Composable (WorkoutSnapshot) -> Unit) {
    val widest = FakeWorkouts.otherGymPerSide.withLast { it.copy(previousLoadKg = 465.0) }
    listOf(FakeWorkouts.otherGym to "kg", FakeWorkouts.otherGymPerSide to "kg", widest to "lb").forEach { (row, unit) ->
        val here = drawnLine(device, row.withLast { it.copy(fromOtherGym = false) }, unit, screen)
        val elsewhere = drawnLine(device, row, unit, screen)
        val where = "${row.name} in $unit on ${device.id}"
        println("LINE $where | ${here?.label} ${here?.figures} | ${elsewhere?.label} ${elsewhere?.figures} | ${elsewhere?.bounds} gap ${elsewhere?.gap}")
        // Enlarged text needs the room, so the page leaves the line out.
        if (device.fontScale > 1f) {
            assertNull(where, here)
            assertNull(where, elsewhere)
            return@forEach
        }
        assertEquals(where, "Last", here!!.label)
        assertEquals(where, "Other gym", elsewhere!!.label)
        listOf(here, elsewhere).forEach { line ->
            assertTrue("$where: ${line.label} ${line.figures} runs off the face at ${line.bounds}", line.onFace)
            assertTrue("$where: ${line.figures} is drawn over ${line.label}", line.gap > 0f)
        }
        assertEquals("$where moved", here.bounds.top, elsewhere.bounds.top, 1f)
        assertEquals("$where grew", here.bounds.height, elsewhere.bounds.height, 1f)
        if (row === FakeWorkouts.otherGym) assertTrue("$where lost its unit: ${elsewhere.figures}", elsewhere.figures.startsWith("110 kg × 10"))
    }
}

fun printCaptions(device: WatchDevice) {
    val model = activeSetModel(FakeWorkouts.snapshot(activeExerciseId = "other-gym"))
    val perSide = activeSetModel(FakeWorkouts.snapshot(activeExerciseId = "other-gym-per-side"))
    listOf(
        loadCaption(model, 100.0, "kg"), "kg · suggested · other gym 110 kg × 10", "kg · last set · other gym 110 kg × 10",
        loadCaption(perSide, 100.0, "kg"), "kg/side · suggested · other gym 102.25 kg/side × 12", "kg · suggested · other gym 102.25 kg × 12",
        "kg · suggested · last 102.25 kg × 12", "Other gym 10 · Target 4–6", "Other gym 2 · Target 1"
    ).forEach { caption ->
        RuntimeEnvironment.setQualifiers(device.qualifiers)
        RuntimeEnvironment.setFontScale(device.fontScale)
        val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
        val activity = controller.get()
        activity.resources.configuration.fontWeightAdjustment = if (device.boldText) BOLD_TEXT_ADJUSTMENT else 0
        activity.setContent { WearWorkoutTheme { AppScaffold { ValueAdjuster("Load", "97.5", caption, true, { true }, {}) } } }
        settle(1_000)
        val shown = findCompose(activity.window.decorView)!!.semanticsOwner.getAllSemanticsNodes(mergingEnabled = false)
            .filter { it.layoutInfo.isPlaced }.mapNotNull { it.text() }.filter { it !in listOf("Load", "97.5") }
        println("CAPTION ${device.id} | $caption | $shown")
        controller.pause().stop().destroy()
    }
}

private fun WorkoutExercise.withLast(change: (SetSuggestion) -> SetSuggestion) =
    copy(sets = sets.map { it.copy(suggestion = change(it.suggestion!!)) })

private fun drawnLine(device: WatchDevice, row: WorkoutExercise, unit: String, screen: @Composable (WorkoutSnapshot) -> Unit): DrawnLine? {
    RuntimeEnvironment.setQualifiers(device.qualifiers)
    RuntimeEnvironment.setFontScale(device.fontScale)
    val snapshot = FakeWorkouts.snapshot(session = FakeWorkouts.session.copy(exercises = listOf(row)), activeExerciseId = row.id, unit = unit)
    val context = requireNotNull(setContext(activeSetModel(snapshot), unit)) { "no line for ${row.name}" }
    val controller = Robolectric.buildActivity(ComponentActivity::class.java).setup()
    val activity = controller.get()
    activity.resources.configuration.fontWeightAdjustment = if (device.boldText) BOLD_TEXT_ADJUSTMENT else 0
    activity.setContent { WearWorkoutTheme { AppScaffold { screen(snapshot) } } }
    settle(2_000)
    val root = activity.window.decorView
    val round = activity.resources.configuration.isScreenRound
    // Every wording is composed so it can be measured; only the one chosen is placed.
    val placed = requireNotNull(findCompose(root)) { "no Compose view" }.semanticsOwner.getAllSemanticsNodes(mergingEnabled = false)
        .filter { it.layoutInfo.isPlaced }
    val label = placed.filter { it.text() == context.label }
    val figures = placed.filter { it.text() in context.values }
    fun onFace(x: Float, y: Float) = if (round) hypot(x - root.width / 2f, y - root.height / 2f) <= root.width / 2f
        else x >= 0 && y >= 0 && x <= root.width && y <= root.height
    val line = if (label.isEmpty() && figures.isEmpty()) null else {
        assertEquals("${context.label} on ${device.id}", 1, label.size)
        assertEquals("the figures after ${context.label} for ${row.name} in $unit on ${device.id}", 1, figures.size)
        val name = label.single().drawnBounds()
        val value = figures.single().drawnBounds()
        val bounds = Rect(minOf(name.left, value.left), minOf(name.top, value.top), maxOf(name.right, value.right), maxOf(name.bottom, value.bottom))
        DrawnLine(
            context.label, figures.single().text()!!, bounds, value.left - name.right,
            listOf(bounds.topLeft, bounds.topRight, bounds.bottomLeft, bounds.bottomRight).all { onFace(it.x, it.y) }
        )
    }
    controller.pause().stop().destroy()
    return line
}

private fun SemanticsNode.text(): String? = config.getOrNull(SemanticsProperties.Text)?.joinToString("")

/** Where it was laid out, even past the edge of the window. */
private fun SemanticsNode.drawnBounds() = Rect(positionInWindow, size.toSize())
