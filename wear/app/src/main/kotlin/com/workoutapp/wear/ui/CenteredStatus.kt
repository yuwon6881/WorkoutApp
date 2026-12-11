package com.workoutapp.wear.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.CompactButton
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.ui.theme.Palette

/**
 * A one-message screen: an optional mark, a title and one short line, centred in the face above a single
 * edge action. A list would pin these few lines to the top and leave the middle of the face empty.
 */
@Composable
fun CenteredStatus(
    title: String?,
    body: String?,
    action: String,
    onAction: () -> Unit,
    @DrawableRes icon: Int? = null,
    bodyColor: Color = Palette.Muted,
    actionEnabled: Boolean = true,
    actionDescription: String = action,
    footer: (@Composable ColumnScope.() -> Unit)? = null
) {
    val config = LocalConfiguration.current
    // The middle band of a round face is nearly its full width; a small margin keeps text off the bezel.
    val side = (config.screenWidthDp * if (config.isScreenRound) 0.1f else 0.05f).dp
    ScreenScaffold {
        Box(Modifier.fillMaxSize()) {
            // Centred in the space between the clock and the edge action; if large text makes it taller than
            // that space it scrolls rather than hiding the last line under the edge button.
            Box(
                Modifier
                    .fillMaxSize()
                    .padding(start = side, end = side, top = CLOCK_RESERVE + timeTextAllowance(), bottom = EDGE_RESERVE),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    // At large text the words need the room the mark would take.
                    if (icon != null && !largeText()) HeroIcon(icon, Modifier.padding(bottom = 4.dp))
                    if (title != null) ScreenTitle(title)
                    if (body != null) {
                        Text(
                            body,
                            modifier = Modifier.fillMaxWidth(),
                            style = MaterialTheme.typography.bodyMedium,
                            color = bodyColor,
                            // The column scrolls, so a long message shows whole rather than ending in "…".
                            textAlign = TextAlign.Center
                        )
                    }
                    footer?.invoke(this)
                }
            }
            Box(Modifier.align(Alignment.BottomCenter)) {
                PrimaryEdgeButton(action, onAction, enabled = actionEnabled, description = actionDescription)
            }
        }
    }
}

/** A quiet, text-only action that reads as secondary beside the edge button: no fill, no icon. */
@Composable
fun QuietAction(label: String, color: Color, enabled: Boolean = true, onClick: () -> Unit, modifier: Modifier = Modifier) {
    CompactButton(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier,
        colors = ButtonDefaults.childButtonColors(),
        label = { Text(label, color = if (enabled) color else Palette.Faint, maxLines = 1) }
    )
}

// The clock's band at the top, and the small edge button with a little air above it.
private val CLOCK_RESERVE = 24.dp
private val EDGE_RESERVE = 64.dp
