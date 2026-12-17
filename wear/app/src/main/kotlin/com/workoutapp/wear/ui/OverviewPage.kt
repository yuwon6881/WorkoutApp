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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnScope
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnState
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.FilledTonalButton
import androidx.wear.compose.material3.LinearProgressIndicator
import androidx.wear.compose.material3.LinearProgressIndicatorDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ProgressIndicatorDefaults
import androidx.wear.compose.material3.SurfaceTransformation
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.lazy.TransformationSpec
import com.workoutapp.wear.R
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
    val canPause = !busy && session.active && !pendingFinish
    // Trouble is said at the top; "Synced" is only reassurance and waits at the foot.
    val syncTrouble = sync.tone != SyncTone.Synced || pendingFinish
    WearListScreen(
        state = list,
        // Below the header, Resume or the undo row when there is one, and the sync line.
        revealItem = if (pairingCode != null) 1 + listOf(paused, undoableSet != null, syncTrouble).count { it } else null,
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
        item(key = "header") { OverviewHeader(session, paused, nowEpochMs) }
        if (paused) pauseItem(true, canPause, onPauseResume, spec)
        // A mis-tap on Log is the commonest watch mistake, so taking it back comes straight under the clock.
        if (undoableSet != null) item(key = "undo") {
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
        if (syncTrouble) item(key = "sync") {
            // Without a device session a retry cannot succeed, so the reconnect prompt replaces it.
            if ((queuedCount > 0 || pendingFinish) && !pairingRequired) {
                FilledTonalButton(
                    onClick = onRetrySync,
                    enabled = !busy,
                    modifier = Modifier.fillMaxWidth().listRow(this, spec),
                    transformation = SurfaceTransformation(spec),
                    colors = secondaryButtonColors(),
                    icon = { WearIcon(R.drawable.ic_sync, null, Modifier.size(ButtonDefaults.IconSize), tint = sync.tone.color()) },
                    label = { Text("Sync now") },
                    secondaryLabel = { FittedText(listOf(sync.detail), maxLines = 2) }
                )
            } else {
                Box(Modifier.listRow(this, spec), contentAlignment = Alignment.Center) { SyncStatusLine(sync) }
            }
        }
        if (pairingPromptVisible(pairingRequired, pairingCode)) item(key = "pair") {
            PairPrompt(pairingRequired, pairingCode, pairingChecking, busy, onStartPairing, Modifier.listRow(this, spec))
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
                        containerColor = if (current) Palette.AccentContainer else if (complete) Palette.Surface else Palette.SurfaceRaised,
                        // Finished work steps back so the eye lands on what is left.
                        contentColor = if (current) Palette.Accent else if (complete) Palette.Muted else Palette.Text,
                        secondaryContentColor = Palette.Muted
                    ),
                    icon = if (complete) {
                        { WearIcon(R.drawable.ic_check, null, Modifier.size(ButtonDefaults.SmallIconSize), tint = Palette.Teal) }
                    } else null,
                    // A list row can grow, so the whole name shows however long it is.
                    label = { Text(exercise.name, maxLines = NAME_LINES) },
                    secondaryLabel = plan?.let { { FittedText(it.lines, maxLines = 2) } }
                )
            }
        }
        if (!paused) pauseItem(false, canPause, onPauseResume, spec)
        if (!notificationsAllowed) item(key = "notifications") {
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

/** How long and how far: the active time, the sets logged, and the share of them as a bar. */
@Composable
private fun OverviewHeader(session: WorkoutSession, paused: Boolean, nowEpochMs: Long) {
    val progress = workoutProgress(session)
    val elapsed = elapsedWorkoutSeconds(session, nowEpochMs)?.let(::formatClock) ?: "—"
    val ink = if (paused) Palette.Amber else Palette.Text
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
        Text(
            elapsed,
            modifier = Modifier.semantics { contentDescription = if (paused) "Paused at $elapsed" else "Elapsed $elapsed" },
            // A step below the rest countdown: here the time is context, not what the lifter is waiting on.
            style = MaterialTheme.typography.numeralSmall,
            color = ink
        )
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

/** Resume leads the page while paused, when it is the one thing to do; Pause waits below the exercises. */
private fun TransformingLazyColumnScope.pauseItem(paused: Boolean, enabled: Boolean, onClick: () -> Unit, spec: TransformationSpec) {
    item(key = if (paused) "resume" else "pause") {
        FilledTonalButton(
            onClick = onClick,
            enabled = enabled,
            modifier = Modifier.fillMaxWidth().listRow(this, spec),
            transformation = SurfaceTransformation(spec),
            colors = secondaryButtonColors(),
            icon = { WearIcon(if (paused) R.drawable.ic_play else R.drawable.ic_pause, null, Modifier.size(ButtonDefaults.IconSize)) },
            // One line at any text size: a second one ran under the page dots.
            label = { FittedText(if (paused) listOf("Resume workout", "Resume") else listOf("Pause workout", "Pause")) }
        )
    }
}

private const val PROGRESS_WIDTH = 0.5f
// A button label stops at three lines unless told otherwise, which cut long names at large text.
private const val NAME_LINES = 6
