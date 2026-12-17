package com.workoutapp.wear.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.EdgeButton
import androidx.wear.compose.material3.EdgeButtonSize
import androidx.wear.compose.material3.FilledTonalIconButton
import androidx.wear.compose.material3.IconButtonDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ProgressIndicatorDefaults
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.ui.theme.Palette

/**
 * Full-screen rest countdown. The progress indicator drains toward the deadline persisted in the
 * snapshot against its total duration, so it stays accurate across recreation and page swipes.
 * Round faces use the bezel ring; square faces use a full-width bar under the clock so the ring
 * never collides with the corners or the edge button.
 */
@Composable
fun RestPage(
    restEndsAtEpochMs: Long,
    restDurationMs: Long? = null,
    restGeneration: String?,
    nowEpochMs: Long,
    nextUp: NextUp?,
    busy: Boolean,
    onExtend: () -> Unit,
    onShorten: () -> Unit,
    onSkip: () -> Unit
) {
    val remainingMs = (restEndsAtEpochMs - nowEpochMs).coerceAtLeast(0)
    val rememberedBaseline = remember(restGeneration, restEndsAtEpochMs) { remainingMs.coerceAtLeast(1) }
    val baselineMs = restDurationMs?.takeIf { it > 0 }?.coerceAtLeast(remainingMs) ?: rememberedBaseline
    // Direct 1 Hz progress lets the watch GPU sleep between second ticks instead of spinning at 60 fps.
    val progress = restProgress(remainingMs, baselineMs)
    val seconds = remainingSeconds(restEndsAtEpochMs, nowEpochMs)
    val finished = seconds == 0L
    val config = LocalConfiguration.current
    val round = config.isScreenRound
    val compact = config.screenWidthDp < COMPACT_WATCH_DP
    val shortScreen = config.screenHeightDp <= SHORT_WATCH_DP
    // Large system text grows the TimeText clock; without the allowance it touches the countdown.
    val topPadding = when {
        shortScreen -> 18.dp
        round -> 18.dp
        else -> 16.dp
    } + timeTextAllowance()
    // On a small face at large text the next-set line pushes the countdown into the clock and the
    // ±30 buttons into Skip; the overview page still names the next set.
    val showNextUp = !(largeText() && (compact || shortScreen))
    val bottomPadding = when {
        shortScreen -> 50.dp
        compact -> 56.dp
        else -> 58.dp
    }
    val clockStyle = MaterialTheme.typography.numeralMedium.copy(
        fontSize = when {
            shortScreen -> 22.sp
            compact -> 28.sp
            else -> 40.sp
        },
        lineHeight = when {
            shortScreen -> 24.sp
            compact -> 30.sp
            else -> 44.sp
        }
    )
    val contextStyle = MaterialTheme.typography.labelSmall.copy(
        fontSize = if (shortScreen) 11.sp else 12.sp,
        lineHeight = if (shortScreen) 12.sp else 14.sp
    )
    val edgeLabelStyle = MaterialTheme.typography.labelMedium.copy(
        fontSize = when {
            shortScreen -> 12.sp
            compact -> 13.sp
            else -> 14.sp
        },
        lineHeight = when {
            shortScreen -> 14.sp
            compact -> 16.sp
            else -> 18.sp
        },
        letterSpacing = if (shortScreen) 0.sp else 0.5.sp
    )
    val progressColor = if (finished) Palette.Teal else Palette.Accent
    ScreenScaffold {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            if (round) {
                // Open bottom arc leaves clear space for the Skip/Continue edge button so the ring never collides with it.
                CircularProgressIndicator(
                    progress = { progress },
                    modifier = Modifier.fillMaxSize().padding(2.dp),
                    startAngle = 135f,
                    endAngle = 45f,
                    strokeWidth = 4.dp,
                    colors = ProgressIndicatorDefaults.colors(
                        indicatorColor = progressColor,
                        trackColor = Palette.SurfaceRaised
                    )
                )
            }
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(top = topPadding, bottom = bottomPadding),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(if (shortScreen) 2.dp else 4.dp, Alignment.CenterVertically)
            ) {
                Text(
                    formatClock(seconds),
                    style = clockStyle,
                    color = if (finished) Palette.Teal else Palette.Text
                )
                if (!round) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 24.dp, vertical = 2.dp)
                            .height(4.dp)
                            .clip(RoundedCornerShape(50))
                            .background(Palette.SurfaceRaised)
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxHeight()
                                .fillMaxWidth(progress.coerceIn(0f, 1f))
                                .clip(RoundedCornerShape(50))
                                .background(progressColor)
                        )
                    }
                }
                if (nextUp != null && showNextUp) {
                    val forms = nextUp.detailForms(compact)
                    val spokenLoad = nextUp.loadDetail ?: nextUp.workingLoadDetail?.let { "working $it" }
                    val spoken = listOfNotNull("Next up: ${nextUp.exerciseName}", nextUp.detail, spokenLoad).joinToString(", ")
                    if (compact) {
                        FittedText(
                            forms,
                            modifier = Modifier
                                .widthIn(max = 154.dp)
                                .semantics { contentDescription = spoken },
                            style = contextStyle,
                            color = Palette.Muted,
                            textAlign = TextAlign.Center
                        )
                    } else {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            // The next exercise is named only when it fits whole; the set line below still shows.
                            FittedText(
                                listOf(nextUp.exerciseName),
                                modifier = Modifier.widthIn(max = 164.dp),
                                style = contextStyle,
                                color = Palette.Text,
                                textAlign = TextAlign.Center
                            )
                            FittedText(
                                forms,
                                modifier = Modifier
                                    .widthIn(max = 172.dp)
                                    .semantics { contentDescription = spoken },
                                style = contextStyle,
                                color = Palette.Muted,
                                textAlign = TextAlign.Center
                            )
                        }
                    }
                }
                Row(
                    modifier = Modifier.padding(top = if (shortScreen) 1.dp else 2.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    RestAdjustButton("−30", "Take 30 seconds off the rest", enabled = !busy && !finished, onClick = onShorten)
                    RestAdjustButton("+30", "Add 30 seconds of rest", enabled = !busy, onClick = onExtend)
                }
            }
            EdgeButton(
                onClick = onSkip,
                enabled = !busy,
                modifier = Modifier.align(Alignment.BottomCenter),
                buttonSize = if (shortScreen) EdgeButtonSize.ExtraSmall else EdgeButtonSize.Small
            ) {
                Text(
                    if (finished) "Continue" else "Skip",
                    style = edgeLabelStyle,
                    textAlign = TextAlign.Center,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
private fun RestAdjustButton(label: String, description: String, enabled: Boolean, onClick: () -> Unit) {
    FilledTonalIconButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.size(48.dp).semantics { contentDescription = description },
        colors = IconButtonDefaults.filledTonalIconButtonColors(containerColor = Palette.SurfaceHover, contentColor = Palette.Text)
    ) {
        Text(label, style = MaterialTheme.typography.labelMedium)
    }
}

// Below this width (for example 40 mm faces) the large numerals push the rest controls into the bezel.
private const val COMPACT_WATCH_DP = 200
private const val SHORT_WATCH_DP = 180
