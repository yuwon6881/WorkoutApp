package com.workoutapp.wear.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.sp

/** A number and the width it has, in dp. [scale] is how much smaller than its neighbours it is drawn. */
data class NumeralSlot(val text: String, val widthDp: Float, val scale: Float = 1f)

/**
 * The largest size, from [largest] down to [smallest], at which every number fits its own slot. Numbers
 * side by side share the answer, so a long load (102.25) never reads as less important than the reps
 * beside it: they stay full size while there is room, and step down together when there is not.
 */
fun sharedNumeralSp(slots: List<NumeralSlot>, largest: Float, smallest: Float, step: Float = 1f, widthDp: (text: String, sp: Float) -> Float): Float {
    var size = largest
    while (size > smallest && slots.any { widthDp(it.text, size * it.scale) > it.widthDp }) size -= step
    return size.coerceAtLeast(smallest)
}

/** [sharedNumeralSp] with the numbers measured as they will be drawn, system text size included. */
@Composable
fun rememberSharedNumeralSp(slots: List<NumeralSlot>, style: TextStyle, largest: Float, smallest: Float, step: Float = 1f): Float {
    val measurer = rememberTextMeasurer()
    val density = LocalDensity.current
    return remember(slots, style, largest, smallest, step, density, measurer) {
        sharedNumeralSp(slots, largest, smallest, step) { text, sp ->
            with(density) { measurer.measure(text, style.copy(fontSize = sp.sp, lineHeight = (sp * 1.1f).sp), maxLines = 1, softWrap = false).size.width.toDp().value }
        }
    }
}
