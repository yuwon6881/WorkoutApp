package com.workoutapp.wear.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material3.FilledTonalIconButton
import androidx.wear.compose.material3.IconButtonDefaults
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ScreenScaffoldDefaults
import androidx.wear.compose.material3.Text
import com.workoutapp.wear.R
import com.workoutapp.wear.ui.theme.Palette
import com.workoutapp.wear.ui.theme.rirColor

enum class SetField { Reps, Load, Rir, Time }

/** The values being edited for the current set; they reset whenever the set or display unit changes. */
@Stable
class SetDraft(reps: Int?, load: Double?, rir: String?, seconds: Int? = null) {
    private var sourceReps = reps
    private var sourceLoad = load
    private var sourceRir = rir
    private var sourceSeconds = seconds
    var reps by mutableStateOf(reps)
    var load by mutableStateOf(load)
    var rir by mutableStateOf(rir)
    var seconds by mutableStateOf(seconds)
    /** When the set's stopwatch started; the count is derived from it so a dimmed screen loses nothing. */
    var timerStartedAt by mutableStateOf<Long?>(null)
        private set
    /** Seconds a countdown runs to; null counts up until stopped. */
    var timerTarget by mutableStateOf<Int?>(null)
        private set
    private var timerBase = 0
    private var timerPausedAt by mutableStateOf<Long?>(null)
    val timing: Boolean get() = timerStartedAt != null

    private fun sameDisplayLoad(left: Double?, right: Double?): Boolean =
        if (left == null || right == null) left == right else kotlin.math.abs(left - right) < 1e-6

    /** Remote edits refresh untouched fields; locally adjusted values and running timers stay. */
    fun reconcile(model: ActiveSetModel) {
        if (reps == sourceReps) reps = model.startingReps
        if (sameDisplayLoad(load, sourceLoad)) load = model.startingLoad
        if (rir == sourceRir) rir = model.startingRir
        if (!timing && seconds == sourceSeconds) seconds = model.startingSeconds
        sourceReps = model.startingReps
        sourceLoad = model.startingLoad
        sourceRir = model.startingRir
        sourceSeconds = model.startingSeconds
    }

    fun loadForSubmission(model: ActiveSetModel, unit: String): Double? {
        if (!model.loadEditable) return passthroughLoad(model.set, unit)
        if (load != sourceLoad) return load
        return model.startingLoad
    }

    /**
     * True when a value here is not the one the set already shows. Looking at a suggestion and closing it
     * again must not save it as typed, which would stop it following the sets logged after it.
     */
    fun differsFrom(model: ActiveSetModel): Boolean = if (model.timed) seconds != model.startingSeconds || load != model.startingLoad
        else reps != model.startingReps || load != model.startingLoad || (!model.warmup && rir != model.startingRir)

    /** A time is running or has been taken. */
    val hasTime: Boolean get() = timerStartedAt != null || seconds != null

    fun secondsAt(nowEpochMs: Long): Int? = timerStartedAt?.let { stopwatchSeconds(timerBase, it, timerPausedAt ?: nowEpochMs, timerTarget) } ?: seconds

    fun restoreTimer(timer: com.workoutapp.wear.data.SetTimerSnapshot?) {
        if (timer == null) return
        timerStartedAt = timer.startedAt
        timerBase = timer.baseSeconds
        timerTarget = timer.targetSeconds
        timerPausedAt = timer.pausedAt
        seconds = timer.stoppedSeconds
    }

    fun snapshotTimer() = com.workoutapp.wear.data.SetTimerSnapshot(timerStartedAt, timerBase, timerTarget, seconds, timerPausedAt)

    /** Time left on a running countdown, or null when counting up or stopped. */
    fun remainingAt(nowEpochMs: Long): Int? = timerTarget?.let { target -> secondsAt(nowEpochMs)?.let { target - it } }?.takeIf { timing }

    /**
     * Counts down to a target, or up without one. A partial hold continues; a set already at its
     * target starts a fresh attempt.
     */
    fun startTimer(nowEpochMs: Long, targetSeconds: Int? = null) {
        val entered = seconds ?: 0
        timerBase = if (targetSeconds != null && entered >= targetSeconds) 0 else entered
        timerTarget = targetSeconds
        timerStartedAt = nowEpochMs
        timerPausedAt = null
    }

    /** When a running countdown reaches its target. */
    fun countdownEndsAt(): Long? = if (timerPausedAt != null) null else timerStartedAt?.let { started -> timerTarget?.let { started + (it - timerBase) * 1_000L } }

    /** A countdown reached its target: it stops with the target recorded. */
    fun finishCountdown() {
        val target = timerTarget ?: return
        if (!timing) return
        timerStartedAt = null
        seconds = target
    }

    fun stopTimer(nowEpochMs: Long): Int? {
        val reached = secondsAt(nowEpochMs)
        timerStartedAt = null
        seconds = reached?.takeIf { it > 0 }
        return seconds
    }
}

sealed interface SetAction {
    data object Log : SetAction
    data object EnterReps : SetAction
    data object Resume : SetAction
    data object NextExercise : SetAction
    data object Finish : SetAction
    /** Nothing to log or finish until the phone adds an exercise. */
    data object AwaitExercises : SetAction
}

fun setAction(
    model: ActiveSetModel,
    paused: Boolean,
    allLogged: Boolean,
    reps: Int? = model.startingReps,
    canFinish: Boolean = true
): SetAction = when {
    paused -> SetAction.Resume
    model.set != null && !model.timed && reps == null -> SetAction.EnterReps
    model.set != null -> SetAction.Log
    // Finishing needs a logged working set, so an empty workout must not offer a Finish the server refuses.
    model.awaitingExercises || (allLogged && !canFinish) -> SetAction.AwaitExercises
    allLogged -> SetAction.Finish
    else -> SetAction.NextExercise
}

/**
 * The glanceable "now" page: what to do, the values that will be logged, and one Log action that
 * fits on the first screen. Each value opens the crown editor rather than crowding the round face.
 */
@Composable
fun SetPage(
    model: ActiveSetModel,
    exercises: List<BezelExercise>,
    draft: SetDraft,
    unit: String,
    action: SetAction,
    paused: Boolean,
    pausedRestSeconds: Long?,
    restComplete: Boolean,
    sync: SyncStatus,
    busy: Boolean,
    message: String?,
    error: String?,
    now: () -> Long,
    onAdjust: (SetField) -> Unit,
    onToggleTimer: () -> Unit,
    onAction: (SetAction) -> Unit
) {
    val editable = model.set != null && !paused && !busy
    val timerState = if (model.timed) TimerState(draft.timing, draft.hasTime) else null
    // With large text or on a short face the page only fits above the Log action without a separate
    // feedback row, so the message briefly replaces the state line; the overview still shows it in full.
    val compactFeedback = largeText() || LocalConfiguration.current.screenHeightDp < SHORT_FACE_DP
    // Beside a hold's time and its start button there is room for the passive bodyweight tile only on a
    // wide face at normal text; elsewhere it clipped to "Bod", and the time matters more than the reminder.
    val hideBodyweightTile = model.timed && (largeText() || LocalConfiguration.current.screenWidthDp < SHORT_FACE_DP)
    if (LocalConfiguration.current.isScreenRound && exercises.isNotEmpty()) {
        SetBezel(exercises, warmup = model.warmup, modifier = Modifier.fillMaxSize().padding(1.dp))
    }
    WearListScreen(
        edgeButton = { SetEdgeButton(action, busy, timerState) { onAction(action) } },
        edgeButtonSpacing = ScreenScaffoldDefaults.EdgeButtonMinSpacing,
        // A glance, not a list: what fits sits midway between the clock and the Log action, with the
        // spare room shared above and below, and only a page too long for the face starts at the top.
        verticalArrangement = Arrangement.spacedBy(SET_ROW_GAP, Alignment.CenterVertically)
    ) { spec ->
        item {
            Column(
                // Not height-morphed: this row sits in the top transition area, where morphing clipped its edges.
                Modifier.fillMaxWidth().padding(start = topRowInset(), end = topRowInset(), top = underClockGap()),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                SetStateLine(
                    model, action, paused, pausedRestSeconds, restComplete, sync,
                    feedback = if (compactFeedback) inlineFeedback(message, error) else null
                )
                // The name is what the lifter is doing, so it never drops: a name too long for its lines
                // scrolls through once in full rather than ending in "…". Enlarged text gets one line so
                // the Log action stays on the first screen.
                FittedText(
                    listOf(model.exercise.name),
                    // A square face gives this gap to the clock above, so the tiles stay clear of the Log action.
                    modifier = Modifier.fillMaxWidth().padding(top = if (LocalConfiguration.current.isScreenRound) 2.dp else 0.dp),
                    style = MaterialTheme.typography.titleSmall.let { it.copy(lineHeight = it.fontSize * 1.2f) },
                    textAlign = TextAlign.Center,
                    maxLines = if (largeText()) 1 else 2,
                    scrollWhenTooLong = true
                )
            }
        }
        // With every set logged the "All N done" line and the Next/Finish action say it all.
        if (model.set != null) {
            item {
                val loadValue = if (model.loadEditable) loadTileValue(model, draft.load) else null
                val config = LocalConfiguration.current
                val roomy = config.screenHeightDp >= ROOMY_FACE_DP && !largeText()
                val compactTimed = model.timed && model.loadEditable && config.screenWidthDp < SHORT_FACE_DP
                val remaining = if (model.timed) draft.remainingAt(now()) else null
                val shownSeconds = if (model.timed) remaining ?: draft.secondsAt(now()) else null
                val timeText = if (model.timed) formatSetSeconds(shownSeconds ?: model.targetSeconds) else null
                val showBodyweight = !model.loadEditable && model.resistanceMode == "bodyweight" && !hideBodyweightTile
                val showRir = !model.warmup && !model.timed && model.trackRir
                val tiles = listOfNotNull(
                    loadValue?.let { it to TileWidth.Wide },
                    (PASSIVE_VALUE to TileWidth.Passive).takeIf { showBodyweight },
                    timeText?.let { it to TileWidth.Lead },
                    ((draft.reps?.toString() ?: "—") to TileWidth.Standard).takeIf { !model.timed },
                    ((draft.rir ?: "—") to TileWidth.Narrow).takeIf { showRir }
                )
                val context = setContext(model, unit)
                BoxWithConstraints(Modifier.listRow(this, spec)) {
                    val timerWidth = if (!model.timed) 0f else (if (compactTimed) COMPACT_TIMER_DP else TIMER_DP)
                    val numeralSp = tileRowNumeralSp(tiles, maxWidth.value - timerWidth - (if (model.timed) TILE_GAP_DP else 0f), if (roomy) ROOMY_SCALE else 1f)
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(if (roomy) 4.dp else 2.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(TILE_GAP_DP.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            // The phone's column order: load, reps (or time), then RIR where the account tracks it.
                            if (model.loadEditable && loadValue != null) {
                                MetricTile(
                                    "load",
                                    TileWidth.Wide,
                                    loadValue,
                                    loadTileCaption(model, unit),
                                    editable,
                                    numeralSp
                                ) { onAdjust(SetField.Load) }
                            } else if (showBodyweight) {
                                MetricTile("load", TileWidth.Passive, PASSIVE_VALUE, "weight", enabled = true, numeralSp, valueColor = Palette.Muted, onClick = null)
                            }
                            if (timeText != null) {
                                MetricTile(
                                    "time",
                                    TileWidth.Lead,
                                    timeText,
                                    when {
                                        remaining != null -> "left"
                                        draft.timing -> "timing"
                                        shownSeconds == null && model.targetSeconds != null -> "target"
                                        else -> "time"
                                    },
                                    editable && !draft.timing,
                                    numeralSp,
                                    valueColor = if (draft.timing) Palette.Accent else if (shownSeconds == null) Palette.Muted else Palette.Text,
                                    highlighted = draft.timing
                                ) { onAdjust(SetField.Time) }
                            } else {
                                MetricTile("reps", TileWidth.Standard, draft.reps?.toString() ?: "—", "reps", editable, numeralSp) {
                                    onAdjust(SetField.Reps)
                                }
                            }
                            if (showRir) {
                                MetricTile("RIR", TileWidth.Narrow, draft.rir ?: "—", "RIR", editable, numeralSp, valueColor = rirColor(draft.rir)) {
                                    onAdjust(SetField.Rir)
                                }
                            }
                            // A timed set has no RIR, so its free slot holds the start/stop control beside the time.
                            if (model.timed) TimerToggle(draft.timing, enabled = editable, compact = compactTimed, onClick = onToggleTimer)
                        }
                        if (context != null && !largeText()) SetContextLine(context, roomy, if (model.warmup) Palette.Blue else Palette.Muted)
                    }
                }
            }
        }
        if (!compactFeedback && hasFeedback(message, error)) item { Feedback(message, error, Modifier.listRow(this, spec)) }
    }
}

/**
 * One value of the set and its unit, standing straight on the canvas: a frame around each number would only
 * take the room that lets it be read at arm's length. When editable the whole slot opens its crown editor.
 */
@Composable
private fun RowScope.MetricTile(
    name: String,
    width: TileWidth,
    value: String,
    caption: String,
    enabled: Boolean,
    numeralSp: Float,
    valueColor: Color = Palette.Text,
    highlighted: Boolean = false,
    onClick: (() -> Unit)?
) {
    val config = LocalConfiguration.current
    // A larger face spends its spare height on taller slots and larger numerals, not on a gap above the Log action.
    val roomy = config.screenHeightDp >= ROOMY_FACE_DP && !largeText()
    Column(
        modifier = Modifier
            .weight(width.weight)
            .heightIn(min = if (roomy) 68.dp else 48.dp)
            .clip(RoundedCornerShape(if (roomy) 20.dp else 14.dp))
            .then(
                if (onClick == null) Modifier
                else Modifier.clickable(enabled = enabled, role = Role.Button, onClickLabel = "Adjust $name", onClick = onClick)
            )
            .padding(horizontal = 2.dp, vertical = 1.dp)
            // Spoken with its unit ("load 82.5 kg"); a caption that repeats the name ("RIR") is not read twice.
            .semantics { contentDescription = if (caption == name) "$name $value" else "$name $value $caption" },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        val passive = onClick == null
        // Line heights hug the glyphs so the tile stays one touch target tall at large text sizes, and the
        // font's spare leading above the first line and below the last is trimmed so the value and its
        // caption sit on the tile's true vertical centre instead of riding high. A word smaller than the
        // numbers keeps their line, so it stands on the same baseline.
        Text(
            value,
            style = MaterialTheme.typography.numeralExtraSmall.copy(
                fontSize = numeralSp.sp * (if (passive) PASSIVE_VALUE_SCALE else 1f),
                lineHeight = numeralSp.sp * 1.1f,
                lineHeightStyle = if (passive) BaselineLines else TrimmedLines
            ),
            color = if (enabled || highlighted || passive) valueColor else Palette.Muted,
            maxLines = 1
        )
        Text(
            caption,
            style = MaterialTheme.typography.labelSmall.copy(lineHeightStyle = TrimmedLines),
            fontSize = if (roomy) 14.sp else 12.sp,
            lineHeight = if (roomy) 16.sp else 14.sp,
            color = if (highlighted) Palette.Accent else Palette.Muted,
            maxLines = 1
        )
    }
}

/** One numeral size for the whole row of tiles, measured against the slot each tile gets from [rowDp]. */
@Composable
private fun tileRowNumeralSp(tiles: List<Pair<String, TileWidth>>, rowDp: Float, scale: Float): Float {
    val style = MaterialTheme.typography.numeralExtraSmall
    val perWeight = (rowDp - TILE_GAP_DP * (tiles.size - 1)) / tiles.sumOf { it.second.weight.toDouble() }.toFloat()
    val slots = tiles.map { (text, width) ->
        NumeralSlot(text, perWeight * width.weight - TILE_INSET_DP, if (width == TileWidth.Passive) PASSIVE_VALUE_SCALE else 1f)
    }
    val largest = if (largeText()) LARGE_TEXT_NUMERAL_SP else TILE_NUMERAL_SP
    return rememberSharedNumeralSp(slots, style, largest * scale, MIN_TILE_NUMERAL_SP * scale)
}

/** What the tiles are measured against: last time's result, or the working load a warm-up leads to. */
data class SetContext(val label: String, val values: List<String>)

internal fun setContext(model: ActiveSetModel, unit: String): SetContext? = when {
    model.warmup && model.upcomingWorkingLoad != null ->
        SetContext("Working", listOf("${loadTileValue(model, model.upcomingWorkingLoad)} ${loadTileCaption(model, unit)}"))
    !model.warmup && model.previousSummary != null ->
        SetContext(model.previousLabel, listOfNotNull(model.previousSummary, model.previousCompact, model.previousBare).distinct())
    else -> null
}

/**
 * The context under the tiles. Its figures are what the lifter compares the tiles with, so they read in the
 * text colour at a size legible at arm's length; only the word naming them is quiet.
 */
@Composable
private fun SetContextLine(context: SetContext, roomy: Boolean, labelColor: Color) {
    val style = MaterialTheme.typography.labelSmall.copy(fontSize = if (roomy) 13.sp else 12.sp, lineHeight = if (roomy) 16.sp else 14.sp)
    Row(
        Modifier.padding(horizontal = 4.dp).semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(context.label, style = style, color = labelColor, maxLines = 1)
        FittedText(context.values, modifier = Modifier.weight(1f, fill = false), style = style, color = Palette.Text)
    }
}

/**
 * Share of the row each tile takes, by how much the value matters and how long it runs: a hold's time
 * leads, a load gets the widest share so even 102.25 stays full-sized on a small face, reps take a
 * standard slot, and RIR needs at most "5+". The passive bodyweight tile is context, not an input.
 */
enum class TileWidth(val weight: Float) { Lead(1.5f), Wide(1.6f), Standard(0.95f), Passive(0.95f), Narrow(0.7f) }

/** Where a timed set stands, so the one edge button can start the hold, then stop and log it. */
data class TimerState(val running: Boolean, val hasTime: Boolean)

@Composable
private fun SetEdgeButton(action: SetAction, busy: Boolean, timer: TimerState?, onClick: () -> Unit) {
    // One wording at every text size: the small edge button holds about eight characters at large text,
    // and the button still announces the full action.
    val label = when (action) {
        SetAction.Log -> when {
            busy -> "Saving"
            timer?.running == true -> "Log time"
            timer != null && !timer.hasTime -> "Start"
            else -> "Log set"
        }
        SetAction.EnterReps -> "Set reps"
        SetAction.Resume -> "Resume"
        SetAction.Finish -> "Finish"
        SetAction.NextExercise -> "Next"
        SetAction.AwaitExercises -> "On phone"
    }
    val description = when {
        busy -> label
        action == SetAction.Log && timer?.running == true -> "Stop timer and log set"
        action == SetAction.Log && timer != null && !timer.hasTime -> "Start timer"
        action == SetAction.AwaitExercises -> "Add a set on your phone"
        else -> label
    }
    PrimaryEdgeButton(label, onClick, enabled = !busy && action != SetAction.AwaitExercises, description = description)
}

/** Feedback squeezed into the state line: its text, and whether it reports a failure. */
private data class InlineFeedback(val text: String, val error: Boolean)

private fun inlineFeedback(message: String?, error: String?): InlineFeedback? = when {
    !error.isNullOrBlank() -> InlineFeedback(error, error = true)
    !message.isNullOrBlank() -> InlineFeedback(message, error = false)
    else -> null
}

@Composable
private fun SetStateLine(
    model: ActiveSetModel,
    action: SetAction,
    paused: Boolean,
    pausedRestSeconds: Long?,
    restComplete: Boolean,
    sync: SyncStatus,
    feedback: InlineFeedback?
) {
    val offline = feedback == null && sync.tone == SyncTone.Offline
    val round = LocalConfiguration.current.isScreenRound
    // The mark brings its own room: small as it is, taking it from the words would cost the set its target. A square
    // face has less to give before the clock's scrim cuts the first letter, so the count is said shorter there too.
    val markRoom = when { !offline -> 0.dp; round -> OFFLINE_MARK + STATE_GAP; else -> STATE_GAP }
    Row(
        modifier = Modifier.widthIn(max = ringedClockMaxWidth() + markRoom),
        horizontalArrangement = Arrangement.spacedBy(STATE_GAP),
        verticalAlignment = Alignment.CenterVertically
    ) {
        when {
            // Feedback is short-lived and takes the whole row so as much of it as possible shows.
            // Its first sentence alone where the whole does not fit ("That didn't work."), so a still face
            // never shows a word cut in half; only a first sentence that is itself too long scrolls.
            feedback != null -> FittedText(
                listOf(feedback.text, firstSentence(feedback.text)).distinct(),
                modifier = Modifier.weight(1f, fill = false),
                style = MaterialTheme.typography.labelSmall,
                color = if (feedback.error) Palette.Red else Palette.Muted,
                scrollWhenTooLong = true
            )
            paused -> {
                StateText("Paused", Palette.Amber)
                // The frozen rest is trailing text so a narrow row shortens it, to its time alone, rather than the state.
                pausedRestSeconds?.let {
                    val rest = "Rest ${formatClock(it)}"
                    FittedText(
                        if (largeText()) listOf(formatClock(it)) else listOf(rest, formatClock(it)),
                        modifier = Modifier.weight(1f, fill = false).semantics { contentDescription = rest },
                        style = stateLineStyle(),
                        color = Palette.Amber
                    )
                }
            }
            model.awaitingExercises || (model.set == null && model.setCount == 0 && action == SetAction.AwaitExercises) ->
                StateText("Add on phone", Palette.Muted)
            model.set == null && model.setCount == 0 -> StateText("No sets", Palette.Muted)
            model.set == null -> StateText("All ${model.setCount} done", Palette.Teal)
            else -> {
                val stateText = when {
                    model.warmup && model.setCount > 1 -> "W${model.setNumber}/${model.setCount}"
                    model.warmup -> "Warm-up"
                    model.superset != null && model.technique != null -> "${model.superset} · ${model.technique}"
                    model.technique != null -> "${model.setNumber}/${model.setCount} · ${model.technique}"
                    model.superset != null -> "${model.superset} · ${model.setNumber}/${model.setCount}"
                    // The ring leaves a small face room for the target only beside the shorter count.
                    tightRing() || (offline && !round) -> "Set ${model.setNumber}/${model.setCount}"
                    else -> "Set ${model.setNumber} of ${model.setCount}"
                }
                val stateColor = when {
                    model.warmup -> Palette.Blue
                    model.technique != null -> Palette.Accent
                    else -> Palette.Text
                }
                StateText(stateText, stateColor)
                when {
                    // Only what needs the lifter outranks the target; a queue empties by itself.
                    sync.tone == SyncTone.Attention -> SyncStatusLine(sync, Modifier.weight(1f, fill = false))
                    restComplete -> StateText("Rest done", Palette.Teal)
                    // The target steps down to its rep range, then drops; the crown editors repeat it in full.
                    else -> FittedText(
                        targetLineForms(model),
                        modifier = Modifier.weight(1f, fill = false),
                        style = stateLineStyle(),
                        color = Palette.Muted
                    )
                }
            }
        }
        if (offline) OfflineMark(sync.spoken)
    }
}

private val STATE_GAP = 6.dp

internal fun firstSentence(text: String): String =
    text.indexOf(". ").takeIf { it > 0 }?.let { text.substring(0, it + 1) } ?: text

@Composable
private fun stateLineStyle(): TextStyle = MaterialTheme.typography.labelSmall.let {
    if (LocalConfiguration.current.screenHeightDp >= ROOMY_FACE_DP && !largeText()) it.copy(fontSize = 13.sp, lineHeight = 16.sp)
    else it.copy(fontSize = 12.sp, lineHeight = 14.sp)
}

/** Starts or stops a timed set without logging it, for a hold taken in parts or timed before logging. */
@Composable
private fun TimerToggle(running: Boolean, enabled: Boolean, compact: Boolean = false, onClick: () -> Unit) {
    val label = if (running) "Stop timer" else "Start timer"
    FilledTonalIconButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier.size((if (compact) COMPACT_TIMER_DP else TIMER_DP).dp).semantics { contentDescription = label },
        colors = IconButtonDefaults.filledTonalIconButtonColors(containerColor = Palette.SurfaceRaised, contentColor = Palette.Text)
    ) {
        WearIcon(if (running) R.drawable.ic_pause else R.drawable.ic_play, null, Modifier.size(IconButtonDefaults.SmallIconSize))
    }
}

/** Where the set stands, in the colour of its state. */
@Composable
private fun StateText(text: String, color: Color) {
    Text(text, style = stateLineStyle().copy(fontWeight = FontWeight.SemiBold), color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

/** The state line's target, longest first: reps and effort, then reps alone for a narrow row. */
fun targetLineForms(model: ActiveSetModel): List<String> = listOfNotNull(targetLine(model), model.targetReps).distinct()

fun targetLine(model: ActiveSetModel): String? {
    val parts = listOfNotNull(
        model.targetReps,
        model.targetRir?.takeIf { !model.warmup }?.let { "$it RIR" }
    )
    return if (parts.isEmpty()) null else parts.joinToString(" · ")
}

/** Short tile caption: the unit, qualified only when the number means something other than total load. */
/**
 * The load tile shows weight added to or taken off bodyweight as a signed number (+15, −20) under the
 * plain unit, which reads as a load where a signed unit caption ("+kg") read as a code.
 */
fun loadTileValue(model: ActiveSetModel, load: Double?): String {
    val value = load?.let(::formatLoad) ?: return "—"
    return when {
        load == 0.0 -> value
        model.resistanceMode == "added" -> "+$value"
        model.resistanceMode == "assistance" -> "−$value"
        else -> value
    }
}

fun loadTileCaption(model: ActiveSetModel, unit: String): String =
    if (model.resistanceMode == "external" && model.exercise.weightBasis == "per_side") "$unit/side" else unit

fun loadUnitCaption(model: ActiveSetModel, unit: String): String = when (model.resistanceMode) {
    "added" -> "+$unit"
    "assistance" -> "−$unit"
    else -> if (model.exercise.weightBasis == "per_side") "$unit/side" else unit
}

private fun sameLoadValue(left: Double?, right: Double?): Boolean =
    left != null && right != null && kotlin.math.abs(left - right) < 1e-6

/** Longer caption for the full-screen editor, where there is room to say where the value came from. */
fun loadCaption(model: ActiveSetModel, load: Double?, unit: String): String {
    val label = when {
        load == null -> "${loadUnitCaption(model, unit)} · not recorded"
        model.resistanceMode == "added" -> "$unit added"
        model.resistanceMode == "assistance" -> "$unit assistance"
        else -> loadUnitCaption(model, unit)
    }
    val base = when {
        load == null -> label
        sameLoadValue(load, model.suggestedLoad) -> "$label · suggested"
        sameLoadValue(load, model.carriedLoad) -> "$label · last set"
        else -> label
    }
    val withPercent = model.percentLoad?.let { "$base · $it" } ?: base
    val context = when {
        model.warmup && model.upcomingWorkingLoad != null ->
            "working ${loadTileValue(model, model.upcomingWorkingLoad)} ${loadTileCaption(model, unit)}"
        !model.warmup && model.previousCompact != null -> "${model.previousLabel.lowercase()} ${model.previousCompact}"
        else -> null
    }
    return context?.let { "$withPercent · $it" } ?: withPercent
}

private val TrimmedLines = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.Both)
private val BaselineLines = LineHeightStyle(LineHeightStyle.Alignment.Proportional, LineHeightStyle.Trim.None)

// A passive tile (the bodyweight reminder) is context, so its word sits a step below the editable numbers.
private const val PASSIVE_VALUE_SCALE = 0.6f
private const val PASSIVE_VALUE = "Body"

// The tiles' numerals: full size, the least they may shrink to, and how much a roomy face enlarges both.
private const val TILE_NUMERAL_SP = 31f
/** Before the system's own enlargement, which brings it back to about the same height. */
private const val LARGE_TEXT_NUMERAL_SP = 22f
private const val MIN_TILE_NUMERAL_SP = 13f
private const val ROOMY_SCALE = 1.2f
private const val TILE_GAP_DP = 4f
/** Kept clear inside a slot, both sides together, so two numbers never run into each other. */
private const val TILE_INSET_DP = 8f
private const val TIMER_DP = 48f
private const val COMPACT_TIMER_DP = 44f

// Below this height (180 dp square and 192 dp small-round faces) a separate feedback row would push or squish the Log action.
private const val SHORT_FACE_DP = 200

private val SET_ROW_GAP = 4.dp

// From this height (a 227 dp large round face) the set tiles grow to use the space above the Log action.
private const val ROOMY_FACE_DP = 210
