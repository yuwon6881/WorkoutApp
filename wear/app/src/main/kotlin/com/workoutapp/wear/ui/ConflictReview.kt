package com.workoutapp.wear.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.TransformingLazyColumnItemScope
import androidx.wear.compose.material3.Button
import androidx.wear.compose.material3.ButtonDefaults
import androidx.wear.compose.material3.Card
import androidx.wear.compose.material3.CardDefaults
import androidx.wear.compose.material3.FilledTonalButton
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.SurfaceTransformation
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.lazy.TransformationSpec
import com.google.gson.JsonParser
import com.workoutapp.wear.R
import com.workoutapp.wear.data.PendingOperation
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSet
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.ui.theme.Palette

@Composable
fun ConflictReview(
    snapshot: WorkoutSnapshot,
    operation: PendingOperation?,
    unit: String,
    pairingRequired: Boolean,
    pairingCode: String?,
    pairingChecking: Boolean,
    busy: Boolean,
    error: String?,
    onResolve: (Boolean) -> Unit,
    onStartPairing: () -> Unit
) {
    val remote = snapshot.conflictSession
    val localSet = operation?.setId?.let { id -> snapshot.session.exercises.asSequence().flatMap { it.sets.asSequence() }.firstOrNull { it.id == id } }
    val remoteSet = operation?.setId?.let { id -> remote?.exercises?.asSequence()?.flatMap { it.sets.asSequence() }?.firstOrNull { it.id == id } }
    val finishAlreadyDone = operation?.type == "finish" && remote?.active == false
    val exerciseName = operation?.setId?.let { id -> snapshot.session.exercises.firstOrNull { row -> row.sets.any { it.id == id } }?.name }
    val timed = operation?.setId?.let { id -> snapshot.session.exercises.firstOrNull { row -> row.sets.any { it.id == id } }?.trackingMode == "duration" } == true

    val subtitle = if (finishAlreadyDone) "Finished in WorkoutApp" else exerciseName
    WearListScreen { spec ->
        // The title asks the one question and the cards answer it; the exercise is named once, above them.
        item { ScreenTitle(if (finishAlreadyDone) "Already finished" else "Which to keep?", Modifier.fillMaxWidth().padding(start = topRowInset(), end = topRowInset(), top = timeTextAllowance())) }
        if (subtitle != null) item {
            // Kept outside height-morphing, like the title above it, so it never clips into the first card.
            // Named only when the whole name fits; a clipped name would not tell the sets apart anyway.
            FittedText(
                listOf(subtitle),
                modifier = Modifier.fillMaxWidth().padding(start = topRowInset(), end = topRowInset(), bottom = 4.dp),
                style = MaterialTheme.typography.labelSmall,
                color = Palette.Muted,
                textAlign = TextAlign.Center
            )
        }
        if (localSet != null || remoteSet != null) {
            item { ComparisonCard("WorkoutApp", conflictSetLines(remoteSet, unit, snapshot.trackRir, timed), highlighted = false, spec = spec, scope = this) }
            item { ComparisonCard("This watch", conflictSetLines(localSet, unit, snapshot.trackRir, timed), highlighted = true, spec = spec, scope = this) }
        } else if (remote != null) {
            val (remoteLines, watchLines) = conflictSessionLines(snapshot, operation, remote)
            item { ComparisonCard("WorkoutApp", remoteLines, highlighted = false, spec = spec, scope = this) }
            item { ComparisonCard("This watch", watchLines, highlighted = true, spec = spec, scope = this) }
        }
        if (pairingPromptVisible(pairingRequired, pairingCode)) item {
            PairPrompt(pairingRequired, pairingCode, pairingChecking, busy, onStartPairing, Modifier.listRow(this, spec))
        }
        item {
            Button(
                onClick = { onResolve(true) },
                enabled = !busy && !finishAlreadyDone,
                modifier = Modifier.fillMaxWidth().listRow(this, spec),
                transformation = SurfaceTransformation(spec),
                icon = { WearIcon(R.drawable.ic_watch, null, Modifier.size(ButtonDefaults.SmallIconSize)) },
                label = { Text(if (busy) "Saving…" else "Keep watch") }
            )
        }
        item {
            FilledTonalButton(
                onClick = { onResolve(false) },
                enabled = !busy,
                modifier = Modifier.fillMaxWidth().listRow(this, spec),
                transformation = SurfaceTransformation(spec),
                colors = secondaryButtonColors(),
                icon = { WearIcon(R.drawable.ic_sync, null, Modifier.size(ButtonDefaults.SmallIconSize)) },
                label = { Text("Use WorkoutApp") }
            )
        }
        if (!error.isNullOrBlank()) item { Feedback(null, error, Modifier.listRow(this, spec)) }
    }
}

/** Passive comparison card: it informs the choice below, so it is deliberately the non-clickable Card. */
@Composable
private fun ComparisonCard(
    source: String,
    lines: ConflictLines,
    highlighted: Boolean,
    spec: TransformationSpec,
    scope: TransformingLazyColumnItemScope
) {
    Card(
        modifier = Modifier.listRow(scope, spec),
        colors = CardDefaults.cardColors(containerColor = if (highlighted) Palette.AccentContainer else Palette.SurfaceRaised),
        transformation = with(scope) { SurfaceTransformation(spec) }
    ) {
        // Centred short lines read as one value at a glance; each steps down to a shorter form on a narrow face.
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(source, style = MaterialTheme.typography.labelSmall, color = if (highlighted) Palette.Accent else Palette.Muted, textAlign = TextAlign.Center)
            FittedText(lines.main, style = MaterialTheme.typography.bodyMedium, color = Palette.Text, textAlign = TextAlign.Center, scrollWhenTooLong = true)
            if (lines.extra.isNotEmpty()) {
                FittedText(lines.extra, style = MaterialTheme.typography.labelSmall, color = Palette.Muted, textAlign = TextAlign.Center)
            }
        }
    }
}

/**
 * One side of a conflict as two short lines, each listed longest first with the shorter forms a narrow
 * face falls back to: the work done on top, its effort (or progress) beneath.
 */
internal data class ConflictLines(val main: List<String>, val extra: List<String> = emptyList())

/** What each side holds, in the lifter's terms; a revision number means nothing to the person choosing. */
internal fun loggedSetsSummary(session: WorkoutSession): List<String> {
    val sets = session.exercises.flatMap { it.sets }
    val count = "${sets.count { it.done }}/${sets.size}"
    return listOf("$count sets logged", "$count sets")
}

/** Pair of (WorkoutApp, This watch) cards for session-level conflicts: finish, pause/resume, and rest. */
internal fun conflictSessionLines(
    snapshot: WorkoutSnapshot,
    operation: PendingOperation?,
    remote: WorkoutSession
): Pair<ConflictLines, ConflictLines> {
    if (operation?.type == "rest") {
        val remoteRest = remote.rest
        val remoteMain = when (remoteRest?.status) {
            "running" -> "Rest running"
            "paused" -> "Rest paused"
            else -> "No rest"
        }
        val remoteExtra = when {
            remoteRest?.status == "paused" && (remoteRest.pausedRemainingMs ?: 0L) > 0L ->
                listOf(formatClock(((remoteRest.pausedRemainingMs ?: 0L) + 999L) / 1_000L))
            else -> emptyList()
        }
        return ConflictLines(listOf(remoteMain), remoteExtra) to ConflictLines(listOf(watchRestActionLabel(operation)))
    }
    val remoteState = when {
        !remote.active -> "Finished"
        operation?.type in setOf("pause", "resume") && remote.pausedAt != null -> "Paused"
        else -> "In progress"
    }
    val watchState = when {
        snapshot.pendingFinish || operation?.type == "finish" -> "Finished"
        operation?.type == "pause" -> "Paused"
        operation?.type == "resume" -> "Resumed"
        else -> "Paused or resumed"
    }
    return ConflictLines(listOf(remoteState), loggedSetsSummary(remote)) to
        ConflictLines(listOf(watchState), loggedSetsSummary(snapshot.session))
}

private fun watchRestActionLabel(operation: PendingOperation): String {
    val request = runCatching { JsonParser.parseString(operation.requestJson).asJsonObject }.getOrNull()
    val action = request?.get("action")?.takeIf { !it.isJsonNull }?.asString
    val seconds = request?.get("seconds")?.takeIf { !it.isJsonNull }?.runCatching { asInt }?.getOrNull()
    return when (action) {
        "extend" -> if (seconds != null) "Rest +${seconds} s" else "Rest extended"
        "shorten" -> if (seconds != null) "Rest −${seconds} s" else "Rest shortened"
        "skip" -> "Rest skipped"
        else -> "Rest changed"
    }
}

internal fun conflictSetLines(set: WorkoutSet?, unit: String, trackRir: Boolean, timed: Boolean): ConflictLines {
    if (set == null) return ConflictLines(listOf("Set removed"))
    val load = set.weightKg?.let { "${formatLoad(kgToDisplay(it, unit))}\u00A0$unit" }
    val isTimed = timed || set.durationSeconds != null
    val performed = if (isTimed) formatSetSeconds(set.durationSeconds) else set.reps?.let { "$it\u00A0reps" }
    // "9 × 77.5 kg" is the lifter's own shorthand for the same set when the spelled-out form does not fit.
    val shorthand = if (!isTimed && set.reps != null && load != null) "${set.reps} × $load" else null
    val main = listOfNotNull(listOfNotNull(performed, load).joinToString(" · ").ifEmpty { null }, shorthand)
        .distinct()
        .ifEmpty { listOf("Nothing entered") }
    val extra = if (trackRir && !isTimed) listOf(set.rir?.let { "RIR\u00A0$it" } ?: "No RIR") else emptyList()
    return ConflictLines(main, extra)
}
