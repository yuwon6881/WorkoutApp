package com.workoutapp.wear.ui

import androidx.compose.foundation.LocalIndication
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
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
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.material3.MaterialTheme
import com.workoutapp.wear.ui.theme.Palette

enum class PillTone(val fill: Color, val ink: Color) {
    Primary(Palette.Accent, Palette.OnAccent),
    Neutral(Palette.SurfaceRaised, Palette.Text),
    Destructive(Palette.RedButton, Palette.Red)
}

/**
 * Every single action that is not the screen's edge button. Its size is a share of the face, never its
 * label's width, so it is the same button on every screen and every watch, and it carries words alone:
 * a small face has no room for a mark that repeats them. [labels] run longest first.
 */
@Composable
fun PillButton(
    labels: List<String>,
    tone: PillTone,
    enabled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    description: String = labels.first()
) {
    val face = LocalConfiguration.current.screenWidthDp.dp
    val press = remember { MutableInteractionSource() }
    // The whole 48 dp band takes the tap; the visible pill is slimmer.
    Box(
        modifier
            .width(face * PILL_WIDTH)
            .heightIn(min = 48.dp)
            .clickable(press, indication = null, enabled = enabled, role = Role.Button, onClick = onClick)
            .clearAndSetSemantics {
                contentDescription = description
                role = Role.Button
                if (enabled) onClick { onClick(); true } else disabled()
            },
        contentAlignment = Alignment.Center
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .height(face * PILL_HEIGHT)
                .clip(CircleShape)
                .background(if (enabled) tone.fill else Palette.SurfaceRaised)
                .indication(press, LocalIndication.current)
                .padding(horizontal = 8.dp),
            contentAlignment = Alignment.Center
        ) {
            FittedText(
                labels,
                style = MaterialTheme.typography.labelMedium,
                color = if (enabled) tone.ink else Palette.Faint,
                textAlign = TextAlign.Center
            )
        }
    }
}

/** A pill as a list row: centred, and left out of the list's edge morphing, which would shrink it as it scrolls. */
fun TransformingLazyColumnScope.pillItem(
    key: String,
    labels: List<String>,
    tone: PillTone,
    enabled: Boolean,
    description: String = labels.first(),
    onClick: () -> Unit
) {
    item(key = key) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            PillButton(labels, tone, enabled, onClick, description = description)
        }
    }
}

/** Disconnecting, wherever it is offered. It is refused while saved changes still need to sync. */
@Composable
fun DisconnectButton(enabled: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, blockedBySync: Boolean = false) {
    PillButton(
        listOf(if (blockedBySync) "Sync first" else "Disconnect"),
        PillTone.Destructive,
        enabled,
        onClick,
        modifier,
        description = if (blockedBySync) "Disconnect, available after syncing" else "Disconnect"
    )
}

private const val PILL_WIDTH = 0.6f
private const val PILL_HEIGHT = 0.165f
