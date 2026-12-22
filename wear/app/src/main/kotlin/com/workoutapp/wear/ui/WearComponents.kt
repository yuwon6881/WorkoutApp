package com.workoutapp.wear.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.lazy.TransformingLazyColumn
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnState
import androidx.wear.compose.foundation.lazy.rememberTransformingLazyColumnState
import androidx.wear.compose.material3.ButtonColors
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.EdgeButton
import androidx.wear.compose.material3.EdgeButtonSize
import androidx.wear.compose.material3.Icon
import androidx.wear.compose.material3.LocalContentColor
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.ScreenScaffoldDefaults
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.lazy.TransformationSpec
import androidx.wear.compose.material3.lazy.rememberTransformationSpec
import androidx.wear.compose.material3.lazy.transformedHeight
import com.workoutapp.wear.ui.theme.Palette

/**
 * One scrolling screen: rotary-aware list, round-screen content padding, scroll-away time text and an
 * optional edge-hugging primary action. Every list screen goes through here so they scroll alike.
 */
@Composable
fun WearListScreen(
    edgeButton: (@Composable BoxScope.() -> Unit)? = null,
    // A glance page that must keep its whole action on the first screen can close the gap above it.
    edgeButtonSpacing: Dp = ScreenScaffoldDefaults.EdgeButtonSpacing,
    /** A row that has just appeared and must be read, such as a pairing code; the list scrolls to it. */
    revealItem: Int? = null,
    /** Kept by the caller where the list must hold its place while it is off screen. */
    state: TransformingLazyColumnState = rememberTransformingLazyColumnState(),
    /** Where rows sit when they do not fill the screen; lists start at the top. */
    verticalArrangement: Arrangement.Vertical = Arrangement.spacedBy(4.dp, Alignment.Top),
    content: TransformingLazyColumnScope.(TransformationSpec) -> Unit
) {
    val spec = rememberTransformationSpec()
    LaunchedEffect(revealItem) { if (revealItem != null) state.animateScrollToItem(revealItem) }
    if (edgeButton != null) {
        ScreenScaffold(scrollState = state, edgeButton = edgeButton, edgeButtonSpacing = edgeButtonSpacing) { padding ->
            TransformingLazyColumn(state = state, contentPadding = padding, verticalArrangement = verticalArrangement) { content(spec) }
        }
    } else {
        ScreenScaffold(scrollState = state) { padding ->
            TransformingLazyColumn(state = state, contentPadding = padding, verticalArrangement = verticalArrangement) { content(spec) }
        }
    }
}

/** Width and height morphing for plain (non-surface) rows so they shrink with their neighbours at the edges. */
fun Modifier.listRow(scope: TransformingLazyColumnItemScope, spec: TransformationSpec): Modifier =
    fillMaxWidth().transformedHeight(scope, spec)

@Composable
fun WearIcon(@DrawableRes id: Int, contentDescription: String?, modifier: Modifier = Modifier, tint: Color = Color.Unspecified) {
    Icon(
        painter = painterResource(id),
        contentDescription = contentDescription,
        modifier = modifier,
        tint = if (tint == Color.Unspecified) LocalContentColor.current else tint
    )
}

/** A decorative mark in a soft accent disc that names a screen's subject at a glance; screen readers skip it. */
@Composable
fun HeroIcon(@DrawableRes id: Int, modifier: Modifier = Modifier) {
    val disc = (LocalConfiguration.current.screenWidthDp * 0.2f).dp
    Box(modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        Box(Modifier.size(disc).clip(CircleShape).background(Palette.AccentContainer), contentAlignment = Alignment.Center) {
            WearIcon(id, null, Modifier.size(disc * 0.55f), tint = Palette.Accent)
        }
    }
}

@Composable
fun ScreenTitle(text: String, modifier: Modifier = Modifier, maxLines: Int = 2, style: TextStyle = MaterialTheme.typography.titleMedium) {
    Text(
        text,
        modifier = modifier.fillMaxWidth(),
        style = style,
        textAlign = TextAlign.Center,
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis
    )
}

@Composable
fun BodyText(text: String, modifier: Modifier = Modifier, color: Color = Palette.Muted) {
    Text(
        text,
        modifier = modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
        style = MaterialTheme.typography.bodySmall,
        color = color,
        textAlign = TextAlign.Center
    )
}

/** Transient confirmations read muted; failures read red and stay until the next action clears them. */
@Composable
fun Feedback(message: String?, error: String?, modifier: Modifier = Modifier) {
    when {
        !error.isNullOrBlank() -> BodyText(error, modifier, color = Palette.Red)
        !message.isNullOrBlank() -> BodyText(message, modifier, color = Palette.Muted)
    }
}

fun hasFeedback(message: String?, error: String?): Boolean = !message.isNullOrBlank() || !error.isNullOrBlank()

/**
 * Tonal rows are secondary actions. Material tints their icons with the primary colour, but iris is
 * kept for the primary action, the current item and progress, so their icons stay neutral.
 */
@Composable
fun secondaryButtonColors(): ButtonColors = ButtonDefaults.filledTonalButtonColors(iconColor = Palette.Text)

/** The screen's one primary action. Short text only: the top of an edge button is too narrow for an icon and a word. */
@Composable
fun PrimaryEdgeButton(label: String, onClick: () -> Unit, enabled: Boolean = true, description: String = label) {
    EdgeButton(
        onClick = onClick,
        modifier = Modifier.semantics { contentDescription = description },
        enabled = enabled,
        buttonSize = EdgeButtonSize.Small
    ) {
        EdgeLabel(label)
    }
}

/**
 * The words on every edge button: as large as the face allows, since they are read mid-set at arm's length.
 * How wide they come out depends on the watch's own font, so a label the curve would cut steps down in size.
 */
@Composable
fun EdgeLabel(label: String) {
    val style = edgeLabelStyle()
    BasicText(
        label,
        style = style.merge(color = LocalContentColor.current, textAlign = TextAlign.Center),
        overflow = TextOverflow.Ellipsis,
        softWrap = false,
        maxLines = 1,
        autoSize = TextAutoSize.StepBased(minFontSize = 11.sp, maxFontSize = style.fontSize, stepSize = 0.5.sp)
    )
}

@Composable
private fun edgeLabelStyle(): TextStyle {
    val config = LocalConfiguration.current
    val (size, line) = when {
        config.screenHeightDp <= 180 -> 13.sp to 15.sp
        config.screenWidthDp < 200 -> 15.sp to 18.sp
        else -> 17.sp to 20.sp
    }
    return MaterialTheme.typography.labelMedium.copy(fontSize = size, lineHeight = line, fontWeight = FontWeight.SemiBold, letterSpacing = 0.sp)
}

/**
 * Extra side inset for a list's first rows, which sit where a round face is narrowest; square faces
 * need none. It scales with the face so a larger watch's wider text still clears the bezel.
 */
@Composable
fun topRowInset(): Dp {
    val config = LocalConfiguration.current
    return if (config.isScreenRound) (config.screenWidthDp * 0.08f).dp else 6.dp
}

/**
 * Widest a single line may run just under the clock. A round face is only about two thirds as wide
 * there, and on a square face the clock's curved scrim reaches into that line's corners, so a long
 * line is capped and ellipsized.
 */
@Composable
fun underClockMaxWidth(): Dp {
    val config = LocalConfiguration.current
    return (config.screenWidthDp * if (config.isScreenRound) 0.65f else 0.70f).dp
}

/** [underClockMaxWidth] inside the set ring: a small face starts its first line higher, where the ring is closest. */
@Composable
fun ringedClockMaxWidth(): Dp = if (tightRing()) (LocalConfiguration.current.screenWidthDp * 0.575f).dp else underClockMaxWidth()

/** Whether the set ring leaves the line under the clock too little room for its usual wording. */
@Composable
fun tightRing(): Boolean = LocalConfiguration.current.let { it.isScreenRound && it.screenWidthDp < 200 }

/**
 * The time text grows with the system font size but the scaffold's top padding does not, so a list's
 * first row moves down by the difference rather than sitting under the clock.
 */
@Composable
fun timeTextAllowance(): Dp = ((LocalDensity.current.fontScale - 1f).coerceAtLeast(0f) * 14f).dp

/**
 * Space above a list's first row. The clock's scrim is curved, so on a square face, and at large text on
 * any face, it reaches lower than the scaffold allows for and would cut into a line or a title.
 */
@Composable
fun underClockGap(): Dp = timeTextAllowance() + when {
    !LocalConfiguration.current.isScreenRound -> 4.dp
    largeText() -> 3.dp
    else -> 2.dp
}

/** Large system text on a watch: layouts drop secondary lines so the values and the action still fit. */
@Composable
fun largeText(): Boolean = LocalDensity.current.fontScale > LARGE_TEXT_SCALE

private const val LARGE_TEXT_SCALE = 1.1f
