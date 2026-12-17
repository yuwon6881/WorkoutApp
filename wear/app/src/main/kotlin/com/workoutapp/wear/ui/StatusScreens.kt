package com.workoutapp.wear.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
import com.workoutapp.wear.ui.theme.Palette

@Composable
fun NoWorkoutScreen(
    busy: Boolean,
    message: String?,
    error: String?,
    onJoin: () -> Unit,
    onDisconnect: () -> Unit
) {
    var confirmDisconnect by rememberSaveable { mutableStateOf(false) }
    val feedback = error?.takeIf { it.isNotBlank() } ?: message?.takeIf { it.isNotBlank() }
    // The watch finds a workout on its own; the edge action asks now.
    CenteredStatus(
        title = "No workout",
        // On a short face at large text the hint would push Disconnect off the first screen; feedback still shows.
        body = feedback ?: "Start one in WorkoutApp.".takeUnless { largeText() && LocalConfiguration.current.screenHeightDp < SHORT_STATUS_FACE_DP },
        shortBody = "Start on your phone.".takeIf { feedback == null },
        bodyColor = if (!error.isNullOrBlank()) Palette.Red else Palette.Muted,
        action = when { busy -> "Checking…"; largeText() -> "Check"; else -> "Check now" },
        actionEnabled = !busy,
        actionDescription = if (busy) "Checking…" else "Check for an active workout",
        onAction = onJoin,
        footer = { DisconnectButton(enabled = !busy, onClick = { confirmDisconnect = true }) }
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
    val showCode = pairingCode != null
    CenteredScreen(
        // While a code waits for approval there is nothing to press here; the phone has the next step.
        edgeAction = if (showCode) null else {
            {
                if (pairingRequired) PrimaryEdgeButton(
                    when { busy -> "Wait…"; largeText() -> "Pair"; else -> "Pair again" },
                    onStartPairing, enabled = !busy, description = "Pair this watch again"
                )
                else PrimaryEdgeButton(
                    when { busy -> if (largeText()) "Wait…" else "Syncing…"; largeText() -> "Sync"; else -> "Sync now" },
                    onSync, enabled = !busy, description = if (busy) "Syncing" else "Sync now"
                )
            }
        }
    ) {
        // The code and its path need the room on a short face at large text.
        if (!(showCode && largeText())) ScreenTitle("Workout finished")
        SyncStatusLine(status)
        if (showCode) PairPrompt(pairingRequired, pairingCode, pairingChecking, busy, onStartPairing)
        if (hasFeedback(message, error)) Feedback(message, error)
        // Nothing can be disconnected until the finish is saved, so the button waits for that.
        if (queuedCount == 0) DisconnectButton(enabled = !busy, onClick = { confirmDisconnect = true })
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

/** Disconnecting drops the device session, so it is refused while saved changes still need to sync. */
fun TransformingLazyColumnScope.disconnectItem(
    enabled: Boolean,
    blockedBySync: Boolean,
    onClick: () -> Unit
) {
    item(key = "disconnect") {
        // Left out of the list's edge morphing, which would shrink it as it scrolls.
        Box(Modifier.fillMaxWidth().padding(top = 4.dp), contentAlignment = Alignment.Center) {
            DisconnectButton(enabled, onClick, blockedBySync = blockedBySync)
        }
    }
}

// The 180 dp square and 192 dp small round faces.
private const val SHORT_STATUS_FACE_DP = 200
