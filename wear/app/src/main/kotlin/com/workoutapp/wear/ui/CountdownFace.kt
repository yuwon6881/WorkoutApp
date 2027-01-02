package com.workoutapp.wear.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onPlaced
import androidx.compose.ui.semantics.clearAndSetSemantics
import com.workoutapp.wear.ui.theme.Palette

/**
 * A whole screen as the countdown: an iris fill as high as the time left, sinking toward the bottom behind
 * [content]. Words that the fill passes go through [CountdownFace.Inked] so they stay readable on both sides.
 * [progress] is read only where the fill is drawn, so its steps leave the rest of the page alone.
 */
@Composable
fun CountdownFace(progress: () -> Float, endsAtEpochMs: Long?, modifier: Modifier = Modifier, content: @Composable CountdownFace.() -> Unit) {
    val placement = remember { FacePlacement() }
    val face = remember(progress, endsAtEpochMs) { CountdownFace(progress, endsAtEpochMs, placement) }
    Box(modifier.onPlaced { placement.face = it }) {
        Fill(progress, endsAtEpochMs, Modifier.matchParentSize())
        face.content()
    }
}

@Composable
private fun Fill(progress: () -> Float, endsAtEpochMs: Long?, modifier: Modifier) {
    val level = countdownProgress(progress(), endsAtEpochMs)
    Box(modifier.drawBehind { if (level > 0f) drawRect(Palette.Accent, topLeft = Offset(0f, size.height * (1f - level))) })
}

class CountdownFace internal constructor(
    private val progress: () -> Float,
    private val endsAtEpochMs: Long?,
    private val placement: FacePlacement
) {
    /**
     * [words] in their usual colours above the fill's edge and in ink below it, cut exactly where the edge
     * crosses them. The ink copy is only paint: screen readers meet the words once.
     */
    @Composable
    fun Inked(words: @Composable (onFill: Boolean) -> Unit) {
        val level = countdownProgress(progress(), endsAtEpochMs)
        var faceHeight by remember { mutableFloatStateOf(0f) }
        var top by remember { mutableFloatStateOf(0f) }
        Box(
            Modifier.onPlaced { own ->
                placement.face?.let { face ->
                    top = face.localPositionOf(own, Offset.Zero).y
                    faceHeight = face.size.height.toFloat()
                }
            }
        ) {
            Box(Modifier.drawWithContent {
                clipRect(bottom = (faceHeight * (1f - level) - top).coerceIn(0f, size.height)) { this@drawWithContent.drawContent() }
            }) { words(false) }
            if (level > 0f) Box(
                Modifier
                    .matchParentSize()
                    .clearAndSetSemantics {}
                    .drawWithContent {
                        clipRect(top = (faceHeight * (1f - level) - top).coerceIn(0f, size.height)) { this@drawWithContent.drawContent() }
                    }
            ) { words(true) }
        }
    }
}

/** Where the face stands, so the words on it can tell how far the fill has sunk past them. */
internal class FacePlacement {
    var face: LayoutCoordinates? = null
}
