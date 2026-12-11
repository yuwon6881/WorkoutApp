package com.workoutapp.wear.ui

import androidx.compose.foundation.basicMarquee
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.wear.compose.material3.LocalTextStyle
import androidx.wear.compose.material3.Text

/**
 * Shows the first of [candidates] that fits whole in the space it is given, or nothing at all. A watch
 * line cut to "Barbell Be…" says less than a shorter phrasing or silence, and the phone shows everything,
 * so long text steps down to a shorter form and then drops rather than being ellipsized.
 *
 * Text that must not disappear (an exercise's name on its own set page) passes [scrollWhenTooLong]: it
 * then scrolls through in full instead.
 *
 * A plain layout rather than BoxWithConstraints, so it can sit in slots (button labels, cards) that ask
 * their content for intrinsic sizes.
 */
@Composable
fun FittedText(
    candidates: List<String>,
    modifier: Modifier = Modifier,
    style: TextStyle = LocalTextStyle.current,
    color: Color = Color.Unspecified,
    textAlign: TextAlign? = null,
    maxLines: Int = 1,
    scrollWhenTooLong: Boolean = false
) {
    val measurer = rememberTextMeasurer()
    val resolved = LocalTextStyle.current.merge(style)
    val spoken = candidates.firstOrNull()
    Layout(
        modifier = modifier.semantics { if (spoken != null) contentDescription = spoken },
        content = {
            candidates.forEach { text ->
                Text(text, style = resolved, color = color, textAlign = textAlign, maxLines = maxLines)
            }
            if (scrollWhenTooLong && spoken != null) {
                Text(
                    spoken,
                    modifier = Modifier.marqueeFade().basicMarquee(iterations = 2, initialDelayMillis = 1_500),
                    style = resolved,
                    color = color,
                    textAlign = textAlign,
                    maxLines = 1,
                    overflow = TextOverflow.Clip
                )
            }
        }
    ) { measurables, constraints ->
        val width = Constraints(maxWidth = constraints.maxWidth)
        val fitting = candidates.indexOfFirst { text ->
            !measurer.measure(text, resolved, TextOverflow.Clip, softWrap = true, maxLines = maxLines, constraints = width).hasVisualOverflow
        }
        val chosen = when {
            fitting >= 0 -> fitting
            scrollWhenTooLong && spoken != null -> candidates.size
            else -> -1
        }
        if (chosen < 0) return@Layout layout(0, 0) {}
        // A centred line spans the width it is given so its alignment holds; otherwise it hugs its text.
        val childConstraints = if (textAlign != null && constraints.hasBoundedWidth) {
            constraints.copy(minWidth = constraints.maxWidth)
        } else {
            constraints.copy(minWidth = 0)
        }
        val placeable = measurables[chosen].measure(childConstraints)
        layout(placeable.width, placeable.height) { placeable.placeRelative(0, 0) }
    }
}

/**
 * Fades both ends of a scrolling line, so a still frame reads as text moving through rather than text
 * cut off at the edge.
 */
fun Modifier.marqueeFade(): Modifier = this
    .graphicsLayer(compositingStrategy = CompositingStrategy.Offscreen)
    .drawWithContent {
        drawContent()
        drawRect(
            brush = Brush.horizontalGradient(
                0f to Color.Transparent,
                LEADING_FADE to Color.Black,
                1f - TRAILING_FADE to Color.Black,
                1f to Color.Transparent
            ),
            blendMode = BlendMode.DstIn
        )
    }

// The line rests at its start, so the leading fade only softens text as it scrolls out; the trailing
// fade is what says "there is more".
private const val LEADING_FADE = 0.04f
private const val TRAILING_FADE = 0.16f
