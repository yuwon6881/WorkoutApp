package com.workoutapp.wear.ui

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.ui.theme.Palette
import java.util.Date

/**
 * What the dimmed, always-on screen shows while a workout is open. It is redrawn about once a
 * minute, so it names the time a rest ends instead of a countdown that would stand still, and it
 * stays mostly black with no filled shapes to spare the battery and the display.
 */
@Composable
fun AmbientScreen(snapshot: WorkoutSnapshot?, nowEpochMs: Long) {
    val context = LocalContext.current
    val time = { at: Long -> DateFormat.getTimeFormat(context).format(Date(at)) }
    // A few pixels of movement each minute, so no letter sits on the same pixels for a whole workout.
    val minute = nowEpochMs / 60_000
    val shiftX = (minute % 3 - 1).toInt() * 3
    val shiftY = (minute / 3 % 3 - 1).toInt() * 3
    Box(Modifier.fillMaxSize().background(Palette.Background), contentAlignment = Alignment.Center) {
        Column(
            Modifier.offset(shiftX.dp, shiftY.dp).padding(horizontal = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            Text(time(nowEpochMs), style = MaterialTheme.typography.numeralSmall.copy(fontWeight = FontWeight.Normal),
                color = Palette.Muted, maxLines = 1)
            ambientLines(snapshot, nowEpochMs, time).forEachIndexed { index, line ->
                Text(line, style = if (index == 0) MaterialTheme.typography.labelMedium else MaterialTheme.typography.labelSmall,
                    color = Palette.Faint, textAlign = TextAlign.Center, maxLines = if (index == 0) 2 else 1,
                    overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** The exercise, then where the lifter is: resting until a time, holding until a time, paused, or on a set. */
internal fun ambientLines(snapshot: WorkoutSnapshot?, nowEpochMs: Long, time: (Long) -> String): List<String> {
    if (snapshot == null || !snapshot.session.active) return listOf("WorkoutApp")
    val model = activeSetModel(snapshot)
    val restEndsAt = snapshot.restEndsAtEpochMs?.takeIf { it > nowEpochMs }
    val activeTimer = model.set?.id?.let { snapshot.setTimers?.get(it) }
    val holdEndsAt = activeTimer?.countdownEndsAt()?.takeIf { it > nowEpochMs }
    val state = when {
        snapshot.session.pausedAt != null -> "Paused"
        restEndsAt != null -> "Rest until ${time(restEndsAt)}"
        holdEndsAt != null -> "Hold until ${time(holdEndsAt)}"
        activeTimer?.startedAt != null -> "Timing set ${model.setNumber} of ${model.setCount}"
        model.awaitingExercises -> "Add exercises on your phone"
        model.set == null || allSetsLogged(snapshot.session) -> "All sets logged"
        model.warmup -> "Warm-up ${model.setNumber} of ${model.setCount}"
        else -> "Set ${model.setNumber} of ${model.setCount}"
    }
    return listOf(model.exercise.name, state)
}
