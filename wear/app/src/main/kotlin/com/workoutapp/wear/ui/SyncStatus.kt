package com.workoutapp.wear.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.R
import com.workoutapp.wear.ui.theme.Palette

enum class SyncTone { Synced, Pending, Syncing, Offline, Attention }

data class SyncStatus(val tone: SyncTone, val label: String, val detail: String) {
    val spoken: String get() = "$label. $detail"
}

/**
 * Edits are saved on the watch first and replayed in order; this names where they stand so the
 * lifter can tell "saved here, not yet in WorkoutApp" apart from "confirmed by WorkoutApp".
 */
fun syncStatus(queuedCount: Int, pairingRequired: Boolean, syncing: Boolean, offline: Boolean = false): SyncStatus = when {
    queuedCount > 0 && pairingRequired -> SyncStatus(
        SyncTone.Attention,
        // A state, not a verb: beside "Pair again" a verb in colour read as a second button.
        "Not paired",
        "${plural(queuedCount, "change")} saved on this watch"
    )
    pairingRequired -> SyncStatus(SyncTone.Attention, "Not paired", "Pair to sync with WorkoutApp")
    // It passes by itself and nothing is lost, so it outranks the queue it holds up and asks for nothing.
    offline && queuedCount > 0 -> SyncStatus(SyncTone.Offline, "Offline · $queuedCount to sync", SAVED_UNTIL_ONLINE)
    offline -> SyncStatus(SyncTone.Offline, "Offline", SAVED_UNTIL_ONLINE)
    queuedCount > 0 && syncing -> SyncStatus(SyncTone.Syncing, "Syncing…", "Sending ${plural(queuedCount, "change")}")
    queuedCount > 0 -> SyncStatus(SyncTone.Pending, "${queuedCount} to sync", "Saved on this watch")
    else -> SyncStatus(SyncTone.Synced, "Synced", "Up to date with WorkoutApp")
}

private const val SAVED_UNTIL_ONLINE = "Changes are saved on this watch and sync by themselves"

fun SyncTone.color(): Color = when (this) {
    SyncTone.Synced -> Palette.Teal
    SyncTone.Pending -> Palette.Amber
    SyncTone.Syncing -> Palette.Blue
    SyncTone.Offline -> Palette.Muted
    SyncTone.Attention -> Palette.Red
}

@Composable
fun SyncDot(tone: SyncTone, modifier: Modifier = Modifier) {
    Box(modifier.size(6.dp).background(tone.color(), CircleShape))
}

/** All an outage needs beside a set: a small mark to see, and the whole of it for a screen reader. */
@Composable
fun OfflineMark(spoken: String?, modifier: Modifier = Modifier) {
    WearIcon(R.drawable.ic_offline, spoken, modifier.size(OFFLINE_MARK), tint = Palette.Muted)
}

internal val OFFLINE_MARK = 13.dp

/** A compact dot-and-label line that sits under a screen title without competing with it. */
@Composable
fun SyncStatusLine(status: SyncStatus, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier.semantics { contentDescription = status.spoken },
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        if (status.tone == SyncTone.Offline) OfflineMark(null) else SyncDot(status.tone)
        // Where "3 to sync" does not fit whole, the coloured dot alone carries the state.
        FittedText(
            listOf(status.label),
            style = MaterialTheme.typography.labelSmall,
            color = if (status.tone == SyncTone.Synced) Palette.Muted else status.tone.color()
        )
    }
}
