package com.workoutapp.wear.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.lazy.TransformationSpec
import com.workoutapp.wear.R
import com.workoutapp.wear.ui.theme.Palette

// These screens also carry "Disconnect watch" below the fold. An edge button only appears once a list is
// scrolled to its end, so the primary action is an in-list button that is visible on the first screen.

@Composable
fun NoWorkoutScreen(
    busy: Boolean,
    message: String?,
    error: String?,
    onJoin: () -> Unit,
    onDisconnect: () -> Unit
) {
    var confirmDisconnect by rememberSaveable { mutableStateOf(false) }
    // The watch finds a workout on its own; the edge action asks now, and disconnecting is a quiet
    // text action rather than a second full-width button competing with it.
    CenteredStatus(
        title = "No workout",
        // On a short face at large text the hint would push Disconnect off the first screen; feedback still shows.
        body = error?.takeIf { it.isNotBlank() } ?: message?.takeIf { it.isNotBlank() }
            ?: "Start one in WorkoutApp.".takeUnless { largeText() && LocalConfiguration.current.screenHeightDp < SHORT_STATUS_FACE_DP },
        bodyColor = if (!error.isNullOrBlank()) Palette.Red else Palette.Muted,
        action = when { busy -> "Checking…"; largeText() -> "Check"; else -> "Check now" },
        actionEnabled = !busy,
        actionDescription = if (busy) "Checking…" else "Check for an active workout",
        onAction = onJoin,
        footer = { QuietAction("Disconnect", Palette.Red, enabled = !busy, onClick = { confirmDisconnect = true }) }
    )
    DisconnectDialog(confirmDisconnect, onDismiss = { confirmDisconnect = false }) {
        confirmDisconnect = false
        onDisconnect()
    }
}

@Composable
fun FinishPendingScreen(
    queuedCount: Int,
    pairingRequired: Boolean,
    pairingCode: String?,
    pairingChecking: Boolean,
    busy: Boolean,
    message: String?,
    error: String?,
    onSync: () -> Unit,
    onStartPairing: () -> Unit,
    onDisconnect: () -> Unit
) {
    var confirmDisconnect by rememberSaveable { mutableStateOf(false) }
    val status = syncStatus(queuedCount, pairingRequired, busy)
    WearListScreen { spec ->
        item { ScreenTitle("Workout finished", Modifier.fillMaxWidth().padding(start = topRowInset(), end = topRowInset(), top = timeTextAllowance())) }
        item {
            Box(Modifier.listRow(this, spec).padding(vertical = 2.dp), contentAlignment = Alignment.Center) {
                SyncStatusLine(status)
            }
        }
        if (pairingPromptVisible(pairingRequired, pairingCode)) {
            item { PairPrompt(pairingRequired, pairingCode, pairingChecking, busy, onStartPairing, Modifier.listRow(this, spec)) }
        } else {
            primaryItem(spec, if (busy) "Syncing…" else "Sync now", R.drawable.ic_sync, enabled = !busy, onClick = onSync)
        }
        if (hasFeedback(message, error)) item { Feedback(message, error, Modifier.listRow(this, spec)) }
        disconnectItem(spec, enabled = !busy && queuedCount == 0, blockedBySync = queuedCount > 0) { confirmDisconnect = true }
    }
    DisconnectDialog(confirmDisconnect, onDismiss = { confirmDisconnect = false }) {
        confirmDisconnect = false
        onDisconnect()
    }
}

@Composable
fun DisconnectDialog(visible: Boolean, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    ConfirmDialog(
        visible = visible,
        title = "Disconnect watch?",
        text = "You'll need to pair it again.",
        destructive = true,
        onConfirm = onConfirm,
        onDismiss = onDismiss
    )
}

/** The screen's one primary action, sized to its label and centred rather than a full-width row. */
private fun TransformingLazyColumnScope.primaryItem(
    spec: TransformationSpec,
    label: String,
    icon: Int,
    enabled: Boolean,
    onClick: () -> Unit
) {
    item {
        Box(Modifier.listRow(this, spec).padding(top = 4.dp), contentAlignment = Alignment.Center) {
            Button(
                onClick = onClick,
                enabled = enabled,
                icon = { WearIcon(icon, null, Modifier.size(ButtonDefaults.IconSize)) },
                label = { Text(label, maxLines = 1) }
            )
        }
    }
}

/**
 * Disconnecting drops the device session, so it is refused while saved changes still need to sync. It is
 * a quiet text action, centred, so it never competes with the screen's primary button.
 */
fun TransformingLazyColumnScope.disconnectItem(
    spec: TransformationSpec,
    enabled: Boolean,
    blockedBySync: Boolean,
    onClick: () -> Unit
) {
    item {
        Box(Modifier.listRow(this, spec).padding(top = 4.dp), contentAlignment = Alignment.Center) {
            QuietAction(if (blockedBySync) "Sync to disconnect" else "Disconnect", Palette.Red, enabled = enabled, onClick = onClick)
        }
    }
}

// The 180 dp square and 192 dp small round faces.
private const val SHORT_STATUS_FACE_DP = 200
