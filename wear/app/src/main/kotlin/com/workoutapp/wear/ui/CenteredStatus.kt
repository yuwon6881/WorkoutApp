package com.workoutapp.wear.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.ui.theme.Palette

/**
 * A screen of a few lines, centred in the space the clock and the edge action leave. A list would pin
 * them to the top and leave the middle of the face empty; if large text makes them taller than that
 * space they scroll rather than hiding the last line under the edge button.
 */
@Composable
fun CenteredScreen(edgeAction: (@Composable () -> Unit)? = null, content: @Composable ColumnScope.() -> Unit) {
    val config = LocalConfiguration.current
    // The middle band of a round face is nearly its full width; a small margin keeps text off the bezel.
    val side = (config.screenWidthDp * if (config.isScreenRound) 0.1f else 0.05f).dp
    val clock = CLOCK_RESERVE + timeTextAllowance()
    ScreenScaffold {
        Box(Modifier.fillMaxSize()) {
            Box(
                Modifier
                    .fillMaxSize()
                    .padding(start = side, end = side, top = clock, bottom = if (edgeAction != null) EDGE_RESERVE else clock),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                    content = content
                )
            }
            if (edgeAction != null) Box(Modifier.align(Alignment.BottomCenter)) { edgeAction() }
        }
    }
}

/** A one-message screen: an optional mark, a title and one short line above a single edge action. */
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
    /** Said instead of [body] where that would not fit on one line. */
    shortBody: String? = null,
    footer: (@Composable ColumnScope.() -> Unit)? = null
) {
    CenteredScreen(edgeAction = { PrimaryEdgeButton(action, onAction, enabled = actionEnabled, description = actionDescription) }) {
        // At large text the words need the room the mark would take.
        if (icon != null && !largeText()) HeroIcon(icon, Modifier.padding(bottom = 4.dp))
        if (title != null) ScreenTitle(title)
        if (body != null && shortBody != null) {
            FittedText(listOf(body, shortBody), style = MaterialTheme.typography.bodySmall, color = bodyColor, textAlign = TextAlign.Center)
        } else if (body != null) {
            Text(
                body,
                modifier = Modifier.fillMaxWidth(),
                style = MaterialTheme.typography.bodySmall,
                color = bodyColor,
                // The column scrolls, so a long message shows whole rather than ending in "…".
                textAlign = TextAlign.Center
            )
        }
        footer?.invoke(this)
    }
}

// The clock's band at the top, and the small edge button with a little air above it.
private val CLOCK_RESERVE = 24.dp
private val EDGE_RESERVE = 64.dp
