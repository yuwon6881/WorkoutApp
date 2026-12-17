package com.workoutapp.wear.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.FilledTonalButton
import androidx.wear.compose.material3.LinearProgressIndicator
import androidx.wear.compose.material3.ListHeader
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ProgressIndicatorDefaults
import androidx.wear.compose.material3.SurfaceTransformation
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.R
import com.workoutapp.wear.data.RestPolicy
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.ui.theme.Palette

/** Whole-session controls: time, progress, sync, pause/resume, exercise jump list and finish. */
@Composable
fun OverviewPage(
    session: WorkoutSession,
    activeExerciseId: String,
    nowEpochMs: Long,
    sync: SyncStatus,
    queuedCount: Int,
    pendingFinish: Boolean,
    pairingRequired: Boolean,
    pairingCode: String?,
    pairingChecking: Boolean,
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
    val progress = workoutProgress(session)
    WearListScreen(
        // Below the clock, the undo row when there is one, progress, pause and sync.
        revealItem = if (pairingCode != null) (if (undoableSet != null) 5 else 4) else null,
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
        item {
            Column(Modifier.fillMaxWidth().padding(start = topRowInset() + 4.dp, end = topRowInset() + 4.dp, top = underClockGap()), horizontalAlignment = Alignment.CenterHorizontally) {
                // Shown only when the whole name fits on one line; the clock is what this page is for.
                FittedText(
                    listOf(session.name),
                    modifier = Modifier.widthIn(max = underClockMaxWidth()),
                    style = MaterialTheme.typography.labelMedium,
                    color = Palette.Muted,
                    textAlign = TextAlign.Center
                )
                Text(
                    elapsedWorkoutSeconds(session, nowEpochMs)?.let(::formatClock) ?: "—",
                    // A step below the rest countdown: here the time is context, not what the lifter is waiting on.
                    style = MaterialTheme.typography.numeralSmall,
                    color = if (paused) Palette.Amber else Palette.Text
                )
                Text(
                    if (paused) "Paused" else "Elapsed",
                    style = MaterialTheme.typography.labelSmall,
                    color = if (paused) Palette.Amber else Palette.Muted
                )
            }
        }
        // A mis-tap on Log is the commonest watch mistake, so taking it back comes straight under the clock,
        // ahead of the progress row, to sit on the first screen of a small watch.
        if (undoableSet != null) item {
            FilledTonalButton(
                onClick = onUndoLastSet,
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().listRow(this, spec),
                transformation = SurfaceTransformation(spec),
                colors = secondaryButtonColors(),
                icon = { WearIcon(R.drawable.ic_undo, null, Modifier.size(ButtonDefaults.IconSize)) },
                label = { FittedText(listOf("Undo last set", "Undo set", "Undo")) },
                // The exercise and values, or the values alone, or nothing: never half a name.
                secondaryLabel = {
                    FittedText(listOf("${undoableSet.exerciseName} · ${undoableSet.summary}", undoableSet.summary))
                }
            )
        }
        item {
            Column(Modifier.listRow(this, spec).padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 4.dp)) {
                Text(
                    "${progress.doneSets} of ${plural(progress.plannedSets, "set")}",
                    modifier = Modifier.fillMaxWidth(),
                    style = MaterialTheme.typography.labelSmall,
                    color = Palette.Text,
                    textAlign = TextAlign.Center
                )
                LinearProgressIndicator(
                    progress = { progress.fraction },
                    modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                    colors = ProgressIndicatorDefaults.colors(indicatorColor = Palette.Accent, trackColor = Palette.SurfaceRaised)
                )
                if (!canFinish && !pendingFinish) {
                    Text(
                        "Log a set to finish",
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                        style = MaterialTheme.typography.labelSmall,
                        color = Palette.Muted,
                        textAlign = TextAlign.Center
                    )
                }
            }
        }
        item {
            FilledTonalButton(
                onClick = onPauseResume,
                enabled = !busy && session.active && !pendingFinish,
                modifier = Modifier.fillMaxWidth().listRow(this, spec),
                transformation = SurfaceTransformation(spec),
                colors = secondaryButtonColors(),
                icon = { WearIcon(if (paused) R.drawable.ic_play else R.drawable.ic_pause, null, Modifier.size(ButtonDefaults.IconSize)) },
                // One line at any text size: a second one ran under the page dots.
                label = { FittedText(if (paused) listOf("Resume workout", "Resume") else listOf("Pause workout", "Pause")) }
            )
        }
        item {
            // Without a device session a retry cannot succeed, so the reconnect prompt replaces it.
            if ((queuedCount > 0 || pendingFinish) && !pairingRequired) {
                FilledTonalButton(
                    onClick = onRetrySync,
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().listRow(this, spec),
                    transformation = SurfaceTransformation(spec),
                    icon = { WearIcon(R.drawable.ic_sync, null, Modifier.size(ButtonDefaults.IconSize), tint = sync.tone.color()) },
                    label = { Text("Sync now") },
                    secondaryLabel = { FittedText(listOf(sync.detail), maxLines = 2) }
                )
            } else {
                Box(Modifier.listRow(this, spec), contentAlignment = Alignment.Center) { SyncStatusLine(sync) }
            }
        }
        if (pairingPromptVisible(pairingRequired, pairingCode)) item {
            PairPrompt(pairingRequired, pairingCode, pairingChecking, busy, onStartPairing, Modifier.listRow(this, spec))
        }
        if (hasFeedback(message, error)) item { Feedback(message, error, Modifier.listRow(this, spec)) }
        item {
            ListHeader(Modifier.listRow(this, spec), transformation = SurfaceTransformation(spec)) {
                Text("Exercises", color = Palette.Muted)
            }
        }
        session.exercises.forEach { exercise ->
            item(key = exercise.id) {
                val exProgress = exerciseProgress(exercise)
                val complete = exercise.sets.isNotEmpty() && exercise.sets.all { it.done }
                val current = exercise.id == activeExerciseId
                val superset = RestPolicy.supersetLabel(session, exercise)
                val progressText = if (current) "Now · ${exProgress.doneSets} of ${exProgress.plannedSets}"
                    else "${exProgress.doneSets} of ${plural(exProgress.plannedSets, "set")}"
                FilledTonalButton(
                    onClick = { onSelectExercise(exercise.id) },
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().listRow(this, spec),
                    transformation = SurfaceTransformation(spec),
                    colors = ButtonDefaults.filledTonalButtonColors(
                        containerColor = if (current) Palette.AccentContainer else Palette.SurfaceRaised,
                        contentColor = if (current) Palette.Accent else Palette.Text,
                        secondaryContentColor = Palette.Muted
                    ),
                    icon = if (complete) {
                        { WearIcon(R.drawable.ic_check, "Complete", Modifier.size(ButtonDefaults.SmallIconSize), tint = Palette.Teal) }
                    } else null,
                    // A list row can grow, so the whole name shows however long it is.
                    label = { Text(exercise.name) },
                    secondaryLabel = { Text(superset?.let { "$it · $progressText" } ?: progressText) }
                )
            }
        }
        if (!notificationsAllowed) item {
            FilledTonalButton(
                onClick = onEnableNotifications,
                modifier = Modifier.fillMaxWidth().listRow(this, spec),
                transformation = SurfaceTransformation(spec),
                colors = secondaryButtonColors(),
                icon = { WearIcon(R.drawable.ic_bell, null, Modifier.size(ButtonDefaults.IconSize)) },
                label = { Text("Allow notifications") },
                secondaryLabel = { Text("Keeps the workout on screen") }
            )
        }
        disconnectItem(
            enabled = !busy && queuedCount == 0 && !pendingFinish,
            blockedBySync = queuedCount > 0 || pendingFinish,
            onClick = onDisconnectRequest
        )
    }
}
