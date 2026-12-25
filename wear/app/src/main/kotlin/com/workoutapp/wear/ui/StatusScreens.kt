package com.workoutapp.wear.ui

import android.os.SystemClock
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.material3.MaterialTheme
import com.workoutapp.wear.data.NextWorkout
import com.workoutapp.wear.data.UpNext
import com.workoutapp.wear.ui.theme.Palette

/**
 * With no workout open: the next one, ready to start, or how to get one when nothing is planned. While WorkoutApp
 * cannot be reached a workout it named before is still offered, and nothing is said about there being none.
 */
@Composable
fun NoWorkoutScreen(
    upNext: UpNext?,
    busy: Boolean,
    message: String?,
    error: String?,
    offline: Boolean = false,
    onStart: (NextWorkout) -> Unit,
    onJoin: () -> Unit,
    onDisconnect: () -> Unit
) {
    var confirmDisconnect by rememberSaveable { mutableStateOf(false) }
    val problem = error?.takeIf { it.isNotBlank() }
    val news = message?.takeIf { it.isNotBlank() }
    val feedback = problem ?: news
    val next = upNext?.workout
    val shownAtMs = remember(next?.templateId) { SystemClock.uptimeMillis() }
    val disconnect: @Composable ColumnScope.() -> Unit = {
        DisconnectButton(enabled = !busy, onClick = { confirmDisconnect = true })
    }
    // Until WorkoutApp has answered, nothing is said about having no workout.
    if (next != null || (upNext == null && problem == null && !offline)) CenteredScreen(
        edgeAction = {
            PrimaryEdgeButton(
                if (busy) "Starting…" else "Start",
                onClick = { if (next != null && isForThisScreen(shownAtMs, SystemClock.uptimeMillis())) onStart(next) },
                enabled = next != null && !busy,
                description = if (busy) "Starting" else "Start ${next?.name ?: "next workout"}"
            )
        },
        below = disconnect
    ) {
        // News is about what came before ("Workout saved."), so it stands above the next workout, not under its name.
        if (news != null) BodyText(news)
        else if (offline && next != null) BodyText("Offline")
        // The name needs the room at large text.
        else if (!largeText()) BodyText("Up next")
        if (next == null) ScreenTitle("Checking…")
        else {
            ScreenTitle(next.name, maxLines = 3, style = MaterialTheme.typography.titleLarge)
            if (problem != null) BodyText(problem, color = Palette.Red)
            else FittedText(
                listOf(nextWorkoutDetail(next), exerciseCount(next.exerciseCount)),
                style = MaterialTheme.typography.bodySmall, color = Palette.Muted, textAlign = TextAlign.Center
            )
        }
    }
    // It reconnects on its own as well; the edge action is for a lifter who knows the connection is back.
    else if (offline && problem == null) CenteredStatus(
        title = "Offline",
        body = news ?: "Reconnects by itself.",
        action = when { busy -> "Checking…"; largeText() -> "Retry"; else -> "Try again" },
        actionEnabled = !busy,
        actionDescription = if (busy) "Checking…" else "Try to reach WorkoutApp again",
        onAction = onJoin,
        below = disconnect
    )
    // The watch finds a workout on its own; the edge action asks now.
    else CenteredStatus(
        title = if (upNext == null) "Couldn't load" else "No workout",
        body = feedback ?: "Start one in WorkoutApp.",
        shortBody = "Start on your phone.".takeIf { feedback == null },
        bodyColor = if (problem != null) Palette.Red else Palette.Muted,
        action = when { busy -> "Checking…"; largeText() -> "Check"; else -> "Check now" },
        actionEnabled = !busy,
        actionDescription = if (busy) "Checking…" else "Check for an active workout",
        onAction = onJoin,
        below = disconnect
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
    offline: Boolean = false,
    onSync: () -> Unit,
    onStartPairing: () -> Unit,
    onDisconnect: () -> Unit
) {
    var confirmDisconnect by rememberSaveable { mutableStateOf(false) }
    val status = syncStatus(queuedCount, pairingRequired, busy, offline)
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
        // Offline the finish is as good as done: one line says so, and what a tap found takes its place for a moment.
        if (status.tone != SyncTone.Offline) SyncStatusLine(status)
        else if (!hasFeedback(message, error)) FittedText(
            listOf("Saved here, syncs by itself", "Syncs by itself"),
            modifier = Modifier.semantics { contentDescription = status.spoken },
            style = MaterialTheme.typography.bodySmall, color = Palette.Muted, textAlign = TextAlign.Center
        )
        if (showCode) PairPrompt(pairingRequired, pairingCode, pairingChecking, busy, onStartPairing, offline = offline)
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
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            DisconnectButton(enabled, onClick, blockedBySync = blockedBySync)
        }
    }
}

/**
 * Start appears where Finish was pressed. A tap sooner than anyone could have read the new screen was meant for
 * the last one, and must not start another workout.
 */
internal fun isForThisScreen(shownAtMs: Long, tappedAtMs: Long): Boolean = tappedAtMs - shownAtMs >= READING_MS

private const val READING_MS = 700L

/** "Week 3 · 6 exercises"; a workout outside a program has no week. */
internal fun nextWorkoutDetail(next: NextWorkout): String =
    listOfNotNull(next.week?.let { "Week $it" }, exerciseCount(next.exerciseCount)).joinToString(" · ")

private fun exerciseCount(count: Int): String = if (count == 1) "1 exercise" else "$count exercises"
