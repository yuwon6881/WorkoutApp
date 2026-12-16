package com.workoutapp.wear.ui

import androidx.annotation.DrawableRes
import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.R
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

/**
 * Disconnecting, wherever it is offered: a small red-tinted button, clearly tappable yet lighter than
 * the screen's primary action. Its size is a share of the face, never its label's width, so it is the
 * same button on every screen and every watch. It is refused while saved changes still need to sync.
 */
@Composable
fun DisconnectButton(enabled: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, blockedBySync: Boolean = false) {
    val face = LocalConfiguration.current.screenWidthDp.dp
    val press = remember { MutableInteractionSource() }
    val ink = if (enabled) Palette.Red else Palette.Faint
    val name = if (blockedBySync) "Disconnect, available after syncing" else "Disconnect"
    // The whole 48 dp band takes the tap; the visible pill is slimmer.
    Box(
        modifier
            .width(face * DISCONNECT_WIDTH)
            .heightIn(min = 48.dp)
            .clickable(press, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .clearAndSetSemantics {
                contentDescription = name
                role = Role.Button
                if (enabled) onClick { onClick(); true } else disabled()
            },
        contentAlignment = Alignment.Center
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .height(face * DISCONNECT_HEIGHT)
                .clip(CircleShape)
                .background(if (enabled) Palette.RedButton else Palette.SurfaceRaised)
                .indication(press, LocalIndication.current),
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Large text needs the mark's room for the word itself.
            if (!largeText()) WearIcon(R.drawable.ic_logout, null, Modifier.size(face * DISCONNECT_ICON), tint = ink)
            Text(if (blockedBySync) "Sync first" else "Disconnect", style = MaterialTheme.typography.labelMedium, color = ink, maxLines = 1)
        }
    }
}

private const val DISCONNECT_WIDTH = 0.6f
private const val DISCONNECT_HEIGHT = 0.165f
private const val DISCONNECT_ICON = 0.08f

// The clock's band at the top, and the small edge button with a little air above it.
private val CLOCK_RESERVE = 24.dp
private val EDGE_RESERVE = 64.dp
