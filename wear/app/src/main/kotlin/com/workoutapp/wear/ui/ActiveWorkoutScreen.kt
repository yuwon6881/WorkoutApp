package com.workoutapp.wear.ui

import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import androidx.compose.ui.platform.LocalContext
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.wear.compose.foundation.lazy.rememberTransformingLazyColumnState
import androidx.wear.compose.foundation.pager.HorizontalPager
import androidx.wear.compose.foundation.pager.rememberPagerState
import androidx.wear.compose.material3.AnimatedPage
import androidx.wear.compose.material3.HorizontalPagerScaffold
import androidx.wear.compose.material3.PagerScaffoldDefaults
import com.workoutapp.wear.data.ServerClock
import com.workoutapp.wear.data.WorkoutRepository
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.service.alertStillMatters
import com.workoutapp.wear.service.vibrateAlert
import com.workoutapp.wear.ui.theme.rirColor
import kotlinx.coroutines.launch

/**
 * The live workout as two pages: "now" (the set to log, or the rest countdown once one is running)
 * and the session overview. Crown-driven value editing and confirmations sit above both pages.
 */
@Composable
fun ActiveWorkoutScreen(
    snapshot: WorkoutSnapshot,
    nowEpochMs: Long,
    queuedCount: Int,
    pairingRequired: Boolean,
    pairingCode: String?,
    pairingChecking: Boolean,
    busy: Boolean,
    notificationsAllowed: Boolean,
    message: String?,
    error: String?,
    onCompleteSet: (reps: Int?, load: Double?, rir: String?, durationSeconds: Int?) -> Unit,
    onSaveSetDraft: (reps: Int?, load: Double?, rir: String?, durationSeconds: Int?) -> Unit = { _, _, _, _ -> },
    onSetTimerChanged: (String, com.workoutapp.wear.data.SetTimerSnapshot) -> Unit,
    /** Records a countdown that reached its target; true when this caller should give the pulse. */
    onCountdownFinished: (setId: String, startedAt: Long) -> Boolean,
    /** Records a rest that reached its deadline while on screen; true when this caller should pulse. */
    onRestExpired: (generation: String) -> Boolean = { false },
    onUndoLastSet: () -> Unit,
    onExtendRest: () -> Unit,
    onShortenRest: () -> Unit,
    onSkipRest: () -> Unit,
    onPauseResume: () -> Unit,
    onFinish: () -> Unit,
    onSelectExercise: (String) -> Unit,
    onRetrySync: () -> Unit,
    onStartPairing: () -> Unit,
    onDisconnect: () -> Unit,
    onEnableNotifications: () -> Unit,
    /** WorkoutApp has not answered for a while; edits are still saved here. */
    offline: Boolean = false,
    initialPage: Int = 0,
    liveClock: Boolean = false
) {
    val session = snapshot.session
    val model = remember(snapshot) { activeSetModel(snapshot) }
    val unit = snapshot.unit
    val paused = session.pausedAt != null
    // One draft per set for the session, so crown edits not yet logged survive a look at another exercise.
    val drafts = remember(session.id, unit, session.isAdHoc) { mutableMapOf<String?, SetDraft>() }
    val draft = drafts.getOrPut(model.set?.id) {
        SetDraft(model.startingReps, model.startingLoad, model.startingRir, model.startingSeconds).apply {
            restoreTimer(snapshot.setTimers?.get(model.set?.id))
        }
    }
    LaunchedEffect(draft, model.set, model.startingLoad, model.startingReps, model.startingRir, model.startingSeconds) {
        draft.reconcile(model)
    }
    // A running timer freezes with the workout and picks up where it stopped; a countdown finished
    // while the screen was off also adopts its final stopped target so the tile never stays stuck running.
    LaunchedEffect(snapshot.setTimers?.get(model.set?.id), session.pausedAt) {
        val timer = snapshot.setTimers?.get(model.set?.id) ?: return@LaunchedEffect
        if (timer.startedAt == null) {
            if (draft.timing && timer.stoppedSeconds != null) draft.restoreTimer(timer)
            return@LaunchedEffect
        }
        val pauseMs = ServerClock.watchMs(session.pausedAt)
            ?: System.currentTimeMillis()
        val current = if (paused) timer.pause(pauseMs) else timer.resume(System.currentTimeMillis())
        draft.restoreTimer(current)
        if (current != timer) model.set?.id?.let { onSetTimerChanged(it, current) }
    }
    var adjusting by rememberSaveable(model.set?.id) { mutableStateOf<SetField?>(null) }
    var confirmFinish by rememberSaveable(session.id) { mutableStateOf(false) }
    var confirmDisconnect by rememberSaveable { mutableStateOf(false) }
    // Held here, above the pages, because a page off screen is thrown away and its own list would restart.
    val overviewList = key(session.id) { rememberTransformingLazyColumnState() }
    val pagerState = rememberPagerState(initialPage = initialPage) { PAGE_COUNT }
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val sync = syncStatus(queuedCount, pairingRequired, busy && queuedCount > 0, offline)
    val restEndsAt = snapshot.restEndsAtEpochMs
    val undoableSet = remember(snapshot, paused) { if (paused) null else undoableSet(snapshot) }
    val canFinish = remember(session) { WorkoutRepository.hasLoggedWorkingSet(session) }
    LaunchedEffect(canFinish) { if (!canFinish) confirmFinish = false }
    val progress = remember(session) { workoutProgress(session) }
    val plans = remember(snapshot, model.exercise.id) { exercisePlans(snapshot, model.exercise.id) }
    // A row added above (an undo, a sync warning) leaves a list scrolled down where it was; one resting at the
    // top stays at the top, so the new row is seen.
    LaunchedEffect(undoableSet != null, sync.tone, paused) {
        if (!overviewList.canScrollBackward && overviewList.anchorItemIndex > 0) overviewList.scrollToItem(0)
    }
    val nextUpPreview = remember(snapshot, model) { nextUp(snapshot, model) }
    var showRestDoneBadge by remember(snapshot.alertedRestGeneration) {
        mutableStateOf(snapshot.alertedRestGeneration != null && restEndsAt == null)
    }

    // Run a 1 Hz clock only while a live second is actually visible (rest countdown, running hold timer,
    // or overview elapsed clock). Rep-based sets sit completely idle between touches to spare battery.
    val needsSecondTick = liveClock && !paused && (
        (pagerState.currentPage == 0 && (restEndsAt != null || (model.timed && draft.timing))) ||
        pagerState.currentPage == 1
    )
    val lifecycleOwner = LocalLifecycleOwner.current
    val tickAnchorMs = when {
        restEndsAt != null -> restEndsAt
        model.timed && draft.timerStartedAt != null -> draft.timerStartedAt ?: 0L
        else -> ServerClock.watchMs(session.startedAt) ?: 0L
    }
    // Read afresh whenever it starts, so a new rest never first shows the time of the clock's last run.
    var tickedNowMs by remember(needsSecondTick, tickAnchorMs) { mutableLongStateOf(System.currentTimeMillis()) }
    // Refresh synchronously on ON_START/ON_RESUME before the first waking frame is drawn; waiting
    // for repeatOnLifecycle leaves the pre-sleep second on screen until the coroutine runs.
    // Keyed like tickedNowMs: a new anchor makes a new state, and the observer must write that one.
    DisposableEffect(needsSecondTick, lifecycleOwner, tickAnchorMs) {
        if (!needsSecondTick) return@DisposableEffect onDispose {}
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_START || event == Lifecycle.Event.ON_RESUME) {
                tickedNowMs = System.currentTimeMillis()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(needsSecondTick, lifecycleOwner, tickAnchorMs) {
        if (!needsSecondTick) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(ON_SCREEN) {
            while (true) {
                val now = System.currentTimeMillis()
                tickedNowMs = now
                delay(nextTickDelay(now, tickAnchorMs))
            }
        }
    }
    // Handed down unread: only the few words and the fill that show the time read it, so a passing second
    // redraws those and nothing else on the page.
    val stillNowMs = if (needsSecondTick) 0L else nowEpochMs
    val now: () -> Long = remember(needsSecondTick, tickAnchorMs, stillNowMs) {
        if (needsSecondTick) ({ tickedNowMs }) else ({ stillNowMs })
    }

    val context = LocalContext.current
    // Keep "Rest done" brief so the next set's rep and RIR target always returns to view.
    LaunchedEffect(snapshot.alertedRestGeneration, restEndsAt) {
        if (snapshot.alertedRestGeneration != null && restEndsAt == null) {
            showRestDoneBadge = true
            delay(REST_DONE_BADGE_MS)
            showRestDoneBadge = false
        } else {
            showRestDoneBadge = false
        }
    }
    // If the foreground service was deferred, finish an elapsed rest on screen with a single pulse.
    LaunchedEffect(restEndsAt, snapshot.restGeneration, paused) {
        if (paused || restEndsAt == null) return@LaunchedEffect
        val generation = snapshot.restGeneration ?: return@LaunchedEffect
        val wait = restEndsAt - System.currentTimeMillis()
        if (wait > 0) delay(wait)
        if (onRestExpired(generation) && alertStillMatters(restEndsAt)) vibrateAlert(context)
    }
    // A countdown finishes itself at its target with the rest-end pulse; the draft keeps the time.
    // The ongoing service watches the same deadline with the screen off; whichever claims it pulses.
    LaunchedEffect(draft, draft.timerStartedAt, draft.timerTarget, paused) {
        if (paused) return@LaunchedEffect
        val target = draft.timerTarget ?: return@LaunchedEffect
        val startedAt = draft.timerStartedAt ?: return@LaunchedEffect
        val endsAt = draft.countdownEndsAt() ?: return@LaunchedEffect
        delay((endsAt - System.currentTimeMillis()).coerceAtLeast(0))
        if (draft.timing && draft.timerTarget == target) {
            draft.finishCountdown()
            val setId = model.set?.id ?: return@LaunchedEffect
            if (onCountdownFinished(setId, startedAt) && alertStillMatters(endsAt)) vibrateAlert(context)
        }
    }

    val onSetAction: (SetAction) -> Unit = { action ->
        when (action) {
            SetAction.Log -> {
                val now = System.currentTimeMillis()
                val load = draft.loadForSubmission(model, unit)
                if (!model.timed) {
                    draft.reps?.let { reps ->
                        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                        onCompleteSet(reps, load, if (model.warmup) null else draft.rir, null)
                    }
                } else if (!draft.timing && draft.seconds == null) {
                    // A timed set with no time yet: the edge button starts the hold.
                    haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                    draft.startTimer(now, model.targetSeconds)
                    model.set?.id?.let { onSetTimerChanged(it, draft.snapshotTimer()) }
                } else {
                    val seconds = if (draft.timing) draft.stopTimer(now) else draft.seconds
                    model.set?.id?.let { onSetTimerChanged(it, draft.snapshotTimer()) }
                    if (seconds != null) {
                        haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                        onCompleteSet(null, load, null, seconds)
                    }
                }
            }
            SetAction.EnterReps -> { showRestDoneBadge = false; adjusting = SetField.Reps }
            SetAction.Resume -> onPauseResume()
            SetAction.Finish -> confirmFinish = true
            SetAction.NextExercise -> nextIncompleteExercise(session, model.exercise.id)?.let { onSelectExercise(it.id) }
            SetAction.AwaitExercises -> Unit
        }
    }

    val persistDraft: () -> Unit = {
        if (model.set != null && !paused && !busy && draft.differsFrom(model)) {
            onSaveSetDraft(
                if (model.timed) null else draft.reps,
                draft.loadForSubmission(model, unit),
                if (model.warmup || model.timed) null else draft.rir,
                if (model.timed) draft.seconds else null
            )
        }
    }

    Box(Modifier.fillMaxSize()) {
        // The indicator fades when idle so it never sits over the edge button a lifter is about to press.
        HorizontalPagerScaffold(pagerState = pagerState, pageIndicatorAnimationSpec = PagerScaffoldDefaults.FadeOutAnimationSpec) {
            HorizontalPager(state = pagerState, userScrollEnabled = adjusting == null) { page ->
                AnimatedPage(pageIndex = page, pagerState = pagerState) {
                    if (page == 0) {
                        val nowPage = if (restEndsAt != null && !paused) {
                            NowPage.Rest(
                                restEndsAtEpochMs = restEndsAt,
                                restDurationMs = snapshot.restDurationMs,
                                restGeneration = snapshot.restGeneration,
                                now = now,
                                nextUp = nextUpPreview
                            )
                        } else {
                            NowPage.Set(
                                model = model,
                                draft = draft,
                                action = setAction(model, paused, allSetsLogged(session), draft.reps, canFinish),
                                paused = paused,
                                pausedRestSeconds = snapshot.pausedRestRemainingMs?.let { (it + 999) / 1_000 },
                                restComplete = showRestDoneBadge && restEndsAt == null,
                                now = now
                            )
                        }
                        AnimatedContent(
                            targetState = nowPage,
                            transitionSpec = { fadeIn(tween(220)) togetherWith fadeOut(tween(160)) },
                            contentKey = { it::class },
                            label = "set-or-rest"
                        ) { shown ->
                            when (shown) {
                                is NowPage.Rest -> RestPage(
                                    restEndsAtEpochMs = shown.restEndsAtEpochMs,
                                    restDurationMs = shown.restDurationMs,
                                    restGeneration = shown.restGeneration,
                                    now = shown.now,
                                    nextUp = shown.nextUp,
                                    busy = busy,
                                    onExtend = onExtendRest,
                                    onShorten = onShortenRest,
                                    onSkip = onSkipRest
                                )
                                is NowPage.Set -> SetPage(
                                    model = shown.model,
                                    exercises = remember(session, shown.model.exercise.id) { bezelExercises(session, shown.model.exercise.id) },
                                    draft = shown.draft,
                                    unit = unit,
                                    action = shown.action,
                                    paused = shown.paused,
                                    pausedRestSeconds = shown.pausedRestSeconds,
                                    restComplete = shown.restComplete,
                                    sync = sync,
                                    busy = busy,
                                    message = message,
                                    error = error,
                                    now = shown.now,
                                    onAdjust = { showRestDoneBadge = false; adjusting = it },
                                    onToggleTimer = {
                                        val nowMs = System.currentTimeMillis()
                                        haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                                        val wasRunning = shown.draft.timing
                                        if (wasRunning) shown.draft.stopTimer(nowMs) else shown.draft.startTimer(nowMs, shown.model.targetSeconds)
                                        shown.model.set?.id?.let { onSetTimerChanged(it, shown.draft.snapshotTimer()) }
                                        if (wasRunning) persistDraft()
                                    },
                                    onAction = onSetAction
                                )
                            }
                        }
                    } else {
                        OverviewPage(
                            session = session,
                            list = overviewList,
                            plans = plans,
                            now = now,
                            sync = sync,
                            queuedCount = queuedCount,
                            pendingFinish = snapshot.pendingFinish,
                            pairingRequired = pairingRequired,
                            pairingCode = pairingCode,
                            pairingChecking = pairingChecking,
                            offline = offline,
                            busy = busy,
                            notificationsAllowed = notificationsAllowed,
                            message = message,
                            error = error,
                            undoableSet = undoableSet,
                            onUndoLastSet = onUndoLastSet,
                            onPauseResume = onPauseResume,
                            canFinish = canFinish,
                            onFinishRequest = { confirmFinish = true },
                            onSelectExercise = { id ->
                                onSelectExercise(id)
                                scope.launch { pagerState.animateScrollToPage(0) }
                            },
                            onRetrySync = onRetrySync,
                            onStartPairing = onStartPairing,
                            onDisconnectRequest = { confirmDisconnect = true },
                            onEnableNotifications = onEnableNotifications
                        )
                    }
                }
            }
        }
        AnimatedVisibility(
            visible = adjusting != null && model.set != null,
            enter = fadeIn(tween(160)) + scaleIn(tween(200), initialScale = 0.94f),
            exit = fadeOut(tween(120)) + scaleOut(tween(120), targetScale = 0.96f)
        ) {
            adjusting?.let { field ->
                SetFieldAdjuster(field, model, draft, unit) {
                    adjusting = null
                    persistDraft()
                }
            }
        }
    }

    ConfirmDialog(
        visible = confirmFinish && canFinish,
        title = "Finish workout?",
        text = finishConfirmationMessage(session, progress),
        destructive = false,
        onConfirm = { confirmFinish = false; onFinish() },
        onDismiss = { confirmFinish = false }
    )
    DisconnectDialog(confirmDisconnect, onDismiss = { confirmDisconnect = false }) {
        confirmDisconnect = false
        onDisconnect()
    }
}

@Composable
private fun SetFieldAdjuster(field: SetField, model: ActiveSetModel, draft: SetDraft, unit: String, onDone: () -> Unit) {
    var typing by rememberSaveable(field) { mutableStateOf(false) }
    fun steppedLoad(up: Boolean) = stepLoad(draft.load, model.loadStep, up, model.availableLoads, LoadEntry.maxLoad(unit))
    when (field) {
        SetField.Reps -> ValueAdjuster(
            title = "Reps",
            value = draft.reps?.toString() ?: "—",
            caption = listOfNotNull(
                model.set?.suggestion?.previousReps?.takeIf { it > 0 && !model.warmup && !model.manualEntry }?.let { "${model.previousLabel} $it" },
                model.targetReps?.let { "Target $it" }
            ).joinToString(" · ").ifEmpty { "reps" },
            canDecrease = (draft.reps ?: MIN_REPS) > MIN_REPS,
            onStep = { up ->
                val before = draft.reps
                val next = before?.let { stepReps(it, up) } ?: MIN_REPS.takeIf { up }
                draft.reps = next
                next != before
            },
            onDone = onDone,
            canIncrease = (draft.reps ?: 0) < MAX_REPS
        )
        SetField.Load -> if (typing) LoadKeypad(
            title = model.loadLabel,
            load = draft.load,
            unit = unit,
            onDone = { draft.load = it; onDone() },
            onBack = { typing = false }
        ) else ValueAdjuster(
            title = model.loadLabel,
            value = draft.load?.let(::formatLoad) ?: "—",
            caption = loadCaption(model, draft.load, unit),
            canDecrease = steppedLoad(false) != draft.load,
            canIncrease = steppedLoad(true) != draft.load,
            destination = { up -> steppedLoad(up).takeIf { it != draft.load }?.let(::formatLoad) },
            onStep = { up -> steppedLoad(up).let { next -> (next != draft.load).also { draft.load = next } } },
            onDone = onDone,
            onType = { typing = true }
        )
        SetField.Rir -> ValueAdjuster(
            title = "RIR",
            value = draft.rir ?: "—",
            caption = listOfNotNull(
                model.set?.suggestion?.previousRir?.takeIf { it.isNotBlank() && !model.manualEntry }?.let { "${model.previousLabel} $it" },
                model.targetRir?.let { "Target $it" }
            ).joinToString(" · ").ifEmpty { "0 = no reps left" },
            canDecrease = draft.rir != "0",
            onStep = { up -> draft.rir.let { before -> draft.rir = stepRir(before, up, model.targetRir); draft.rir != before } },
            onDone = onDone,
            valueColor = rirColor(draft.rir),
            canIncrease = draft.rir != "5+"
        )
        SetField.Time -> ValueAdjuster(
            title = "Time",
            value = formatSetSeconds(draft.seconds),
            caption = model.targetReps?.let { "Target $it" } ?: "min:sec",
            canDecrease = draft.seconds != null,
            onStep = { up -> draft.seconds.let { before -> draft.seconds = stepSeconds(before, up); draft.seconds != before } },
            onDone = onDone,
            canIncrease = (draft.seconds ?: 0) < WorkoutRepository.MAX_SET_SECONDS
        )
    }
}

/**
 * The "now" page's two modes; each carries the state it was chosen from so a fading-out set page
 * stays on the set that was just logged instead of flashing the next set while the rest timer fades
 * in, and a fading-out rest page keeps its countdown instead of flipping to a second set page.
 */
private sealed interface NowPage {
    data class Rest(
        val restEndsAtEpochMs: Long,
        val restDurationMs: Long?,
        val restGeneration: String?,
        val now: () -> Long,
        val nextUp: NextUp?
    ) : NowPage

    data class Set(
        val model: ActiveSetModel,
        val draft: SetDraft,
        val action: SetAction,
        val paused: Boolean,
        val pausedRestSeconds: Long?,
        val restComplete: Boolean,
        val now: () -> Long
    ) : NowPage
}

private const val PAGE_COUNT = 2
private const val REST_DONE_BADGE_MS = 6_000L
