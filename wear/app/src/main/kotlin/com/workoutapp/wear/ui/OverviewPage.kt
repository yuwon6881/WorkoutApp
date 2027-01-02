package com.workoutapp.wear.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnState
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.FilledTonalButton
import androidx.wear.compose.material3.LinearProgressIndicator
import androidx.wear.compose.material3.LinearProgressIndicatorDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ProgressIndicatorDefaults
import androidx.wear.compose.material3.SurfaceTransformation
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.ui.theme.Palette

/**
 * The page beside the set: take the last set back, then see what is coming and jump to it. Pausing and
 * housekeeping come after the exercises, beside Finish, because they are wanted once a workout, not once a set.
 */
@Composable
fun OverviewPage(
    session: WorkoutSession,
    list: TransformingLazyColumnState,
    plans: Map<String, ExercisePlan>,
    now: () -> Long,
    sync: SyncStatus,
    queuedCount: Int,
    pendingFinish: Boolean,
    pairingRequired: Boolean,
    pairingCode: String?,
    pairingChecking: Boolean,
    offline: Boolean,
    busy: Boolean,
    notificationsAllowed: Boolean,
    message: String?,
    error: String?,
    undoableSet: UndoableSet?,
    canFinish: Boolean,
    onUndoLastSet: () -> Unit,
    onPauseResume: () -> Unit,
    onFinishRequest: () -> Unit,
    onSelectExercise: (String) -> Unit,
    onRetrySync: () -> Unit,
    onStartPairing: () -> Unit,
    onDisconnectRequest: () -> Unit,
    onEnableNotifications: () -> Unit
) {
    val paused = session.pausedAt != null
    val canPause = !busy && session.active && !pendingFinish
    // Trouble is said at the top; "Synced" is only reassurance and waits at the foot.
    val syncTrouble = sync.tone != SyncTone.Synced || pendingFinish
    // Without a device session a retry cannot succeed, so the pairing prompt replaces it; offline it retries by itself.
    val canRetrySync = syncTrouble && (queuedCount > 0 || pendingFinish) && !pairingRequired && sync.tone != SyncTone.Offline
    WearListScreen(
        state = list,
        // Below the header, and whichever of Resume, the undo row and the sync rows are there.
        revealItem = if (pairingCode != null) 1 + listOf(paused, undoableSet != null, syncTrouble, canRetrySync).count { it } else null,
        edgeButton = {
            PrimaryEdgeButton(
                if (pendingFinish) "Pending" else "Finish",
                onFinishRequest,
                enabled = !busy && !pendingFinish && session.active && canFinish,
                description = when {
                    pendingFinish -> "Finish pending sync"
                    !canFinish -> "Finish workout, available after the first logged working set"
                    else -> "Finish workout"
                }
            )
        }
    ) { spec ->
        // Every row is keyed, so the list keeps its place by row when one appears or goes above it.
        item(key = "header") { OverviewHeader(session, paused, now) }
        // Resume leads the page while paused, when it is the one thing to do; Pause waits below the exercises.
        if (paused) pillItem("resume", listOf("Resume"), PillTone.Primary, canPause, description = "Resume workout", onClick = onPauseResume)
        // A mis-tap on Log is the commonest watch mistake, so taking it back comes straight under the clock.
        if (undoableSet != null) item(key = "undo") {
            FilledTonalButton(
                onClick = onUndoLastSet,
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().listRow(this, spec),
                transformation = SurfaceTransformation(spec),
                colors = secondaryButtonColors(),
                label = { FittedText(listOf("Undo last set", "Undo set", "Undo")) },
                // The exercise and values, or the values alone, or nothing: never half a name.
                secondaryLabel = {
                    FittedText(listOf("${undoableSet.exerciseName} · ${undoableSet.summary}", undoableSet.summary))
                }
            )
        }
        if (syncTrouble) {
            item(key = "sync") {
                Box(Modifier.listRow(this, spec), contentAlignment = Alignment.Center) { SyncStatusLine(sync) }
            }
            if (canRetrySync) pillItem("sync-now", listOf("Sync now", "Sync"), PillTone.Neutral, enabled = !busy, onClick = onRetrySync)
        }
        if (pairingPromptVisible(pairingRequired, pairingCode)) item(key = "pair") {
            PairPrompt(pairingRequired, pairingCode, pairingChecking, busy, onStartPairing, Modifier.listRow(this, spec), offline)
        }
        if (hasFeedback(message, error)) item(key = "feedback") { Feedback(message, error, Modifier.listRow(this, spec)) }
        session.exercises.forEach { exercise ->
            item(key = exercise.id) {
                val plan = plans[exercise.id]
                val current = plan?.place == ExercisePlace.Now
                val complete = plan?.place == ExercisePlace.Done
                FilledTonalButton(
                    onClick = { onSelectExercise(exercise.id) },
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().listRow(this, spec),
                    transformation = SurfaceTransformation(spec),
                    colors = ButtonDefaults.filledTonalButtonColors(
                        containerColor = when {
                            current -> Palette.AccentContainer
                            complete -> Palette.TealContainer
                            else -> Palette.SurfaceRaised
                        },
                        // Active work reads iris, finished work reads teal, and upcoming work stays neutral ink.
                        contentColor = when {
                            current -> Palette.Accent
                            complete -> Palette.Teal
                            else -> Palette.Text
                        },
                        secondaryContentColor = if (complete) Palette.Teal.copy(alpha = 0.8f) else Palette.Muted
                    ),
                    // One line each, so every row is the same size; the set page it opens shows the whole name.
                    label = { Text(exercise.name, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    secondaryLabel = plan?.let { { FittedText(it.lines) } }
                )
            }
        }
        if (!paused) pillItem("pause", listOf("Pause"), PillTone.Neutral, canPause, description = "Pause workout", onClick = onPauseResume)
        if (!notificationsAllowed) item(key = "notifications") {
            FilledTonalButton(
                onClick = onEnableNotifications,
                modifier = Modifier.fillMaxWidth().listRow(this, spec),
                transformation = SurfaceTransformation(spec),
                colors = secondaryButtonColors(),
                label = { FittedText(listOf("Allow notifications", "Notifications")) },
                secondaryLabel = { FittedText(listOf("Keeps the workout on screen", "Keeps workout on screen", "Needed on screen")) }
            )
        }
        if (!syncTrouble) item(key = "synced") {
            Box(Modifier.listRow(this, spec).padding(top = 4.dp), contentAlignment = Alignment.Center) { SyncStatusLine(sync) }
        }
        disconnectItem(
            enabled = !busy && queuedCount == 0 && !pendingFinish,
            blockedBySync = queuedCount > 0 || pendingFinish,
            onClick = onDisconnectRequest
        )
        // Said beside the button it explains.
        if (!canFinish && !pendingFinish) item(key = "finish-hint") { BodyText("Log a set to finish", Modifier.listRow(this, spec)) }
    }
}

@Composable
private fun ElapsedClock(session: WorkoutSession, paused: Boolean, now: () -> Long) {
    val elapsed = elapsedWorkoutSeconds(session, now())?.let(::formatClock) ?: "—"
    Text(
        elapsed,
        modifier = Modifier.semantics { contentDescription = if (paused) "Paused at $elapsed" else "Elapsed $elapsed" },
        // A step below the rest countdown: here the time is context, not what the lifter is waiting on.
        style = MaterialTheme.typography.numeralSmall,
        color = if (paused) Palette.Amber else Palette.Text
    )
}

/** How long and how far: the active time, the sets logged, and the share of them as a bar. */
@Composable
private fun OverviewHeader(session: WorkoutSession, paused: Boolean, now: () -> Long) {
    val progress = remember(session) { workoutProgress(session) }
    Column(
        Modifier.fillMaxWidth().padding(start = topRowInset() + 4.dp, end = topRowInset() + 4.dp, top = underClockGap(), bottom = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        // Shown only when the whole name fits on one line; the clock is what this page is for.
        FittedText(
            listOf(session.name),
            modifier = Modifier.widthIn(max = underClockMaxWidth()),
            style = MaterialTheme.typography.labelMedium,
            color = Palette.Muted,
            textAlign = TextAlign.Center
        )
        ElapsedClock(session, paused, now)
        val sets = "${progress.doneSets} of ${plural(progress.plannedSets, "set")}"
        FittedText(
            if (paused) listOf("Paused · $sets", "Paused") else listOf(sets),
            style = MaterialTheme.typography.labelSmall,
            color = if (paused) Palette.Amber else Palette.Muted
        )
        LinearProgressIndicator(
            progress = { progress.fraction },
            modifier = Modifier.width((LocalConfiguration.current.screenWidthDp * PROGRESS_WIDTH).dp).padding(top = 4.dp),
            strokeWidth = LinearProgressIndicatorDefaults.StrokeWidthSmall,
            colors = ProgressIndicatorDefaults.colors(indicatorColor = Palette.Accent, trackColor = Palette.SurfaceRaised)
        )
    }
}

private const val PROGRESS_WIDTH = 0.5f
