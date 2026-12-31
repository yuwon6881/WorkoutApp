package com.workoutapp.wear.ui

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.wear.compose.material3.AppScaffold
import com.workoutapp.wear.data.FailureText
import com.workoutapp.wear.data.ServerClock
import com.workoutapp.wear.data.SyncOutcome
import com.workoutapp.wear.data.UpNext
import com.workoutapp.wear.data.WorkoutRepository
import com.workoutapp.wear.data.WorkoutSnapshot
import com.workoutapp.wear.ui.theme.WearWorkoutTheme
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun WearWorkoutApp(notificationsAllowed: Boolean, ambientTick: Int?, onAskNotifications: () -> Unit, onEnableNotifications: () -> Unit) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val repository = remember(context) { WorkoutRepository.get(context) }
    val storeState by repository.state.collectAsState()
    val notice by repository.notice.collectAsState()
    val upNext by repository.upNext.collectAsState()
    val pendingPairing = remember { repository.secureStore.pendingPairing() }
    var pairingCode by remember { mutableStateOf(pendingPairing?.second) }
    var pairingExpiry by remember { mutableStateOf(pendingPairing?.third) }
    var pairingChecking by remember { mutableStateOf(false) }
    var paired by remember { mutableStateOf(repository.isPaired()) }
    var busy by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var refreshError by remember { mutableStateOf<String?>(null) }
    var refreshFailures by remember { mutableIntStateOf(0) }
    /** The last failed read never reached WorkoutApp, rather than being refused by it. */
    var unreachable by remember { mutableStateOf(false) }
    var codeOffline by remember { mutableStateOf(false) }
    var nowEpochMs by remember { mutableStateOf(System.currentTimeMillis()) }
    val scope = rememberCoroutineScope()
    val ambient = ambientTick != null

    // A tap the outage stopped is answered in the quiet voice; red is kept for what will not pass by itself.
    fun report(failure: Exception) {
        val words = FailureText.of(failure, "That didn't work. Try again.")
        if (FailureText.isOutage(failure)) message = words else error = words
    }

    // busy flips before the coroutine starts, so a second tap in the same frame is ignored rather
    // than logging the set twice.
    fun runAction(action: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                action()
            } catch (failure: Exception) {
                report(failure)
            } finally {
                paired = repository.isPaired()
                busy = false
            }
        }
    }

    fun startPairing(waitingMessage: String?) = runAction {
        val pairing = repository.beginPairing()
        pairingCode = pairing.code
        pairingExpiry = pairing.expiresAt
        if (waitingMessage != null) message = waitingMessage
    }

    // Again once notifications are allowed: the workout's notification was dropped until then, and it
    // is what keeps the app in front, and one tap away, while the screen is off.
    LaunchedEffect(notificationsAllowed) { repository.resumeBackgroundTracking() }
    val training = storeState.snapshot?.session?.active == true
    LaunchedEffect(training, notificationsAllowed) {
        if (training && !notificationsAllowed && repository.claimNotificationPrompt()) onAskNotifications()
    }

    // Root clock ticks at 1 Hz only while a pairing code countdown is on screen; ActiveWorkoutScreen
    // runs its own scoped clock only when a rest countdown, timed hold, or elapsed clock is visible.
    LaunchedEffect(lifecycleOwner, ambient, pairingCode) {
        if (ambient || pairingCode == null) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(ON_SCREEN) {
            while (true) {
                nowEpochMs = System.currentTimeMillis()
                delay(nextTickDelay(nowEpochMs, 0L))
            }
        }
    }

    val effectiveRootNowMs = if (ambient) remember(ambientTick) { System.currentTimeMillis() } else nowEpochMs

    // The server is asked once the app is on screen and then holds each next question until something changes, so a set,
    // rest or pause on the phone shows on the wrist as soon as it is saved. While the screen is dimmed
    // the workout service does the waiting.
    LaunchedEffect(lifecycleOwner, ambient) {
        if (ambient) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(ON_SCREEN) {
            repository.screenSeen()
            var waitFailures = 0
            try {
                while (true) {
                    paired = repository.isPaired()
                    if (paired && !busy) {
                        try {
                            repository.refresh()
                            refreshFailures = 0
                            refreshError = null
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (failure: Exception) {
                            refreshFailures++
                            paired = repository.isPaired()
                            unreachable = FailureText.isOutage(failure)
                            // One lost request is everyday on a watch and is asked again at once. An outage is only
                            // ever the quiet offline sign; a refusal is said once, and the set's own line comes back.
                            if (!unreachable && (!paired || refreshFailures == FAILURES_BEFORE_SAYING)) {
                                refreshError = FailureText.of(failure, "Couldn't refresh. Showing saved data.")
                            }
                        }
                    }
                    if (!paired) refreshFailures = 0
                    if (refreshFailures > 0 || !paired) {
                        delay(if (paired) failedRefreshDelayMs(refreshFailures) else UNPAIRED_CHECK_INTERVAL_MS)
                        continue
                    }
                    try {
                        // Nothing moved and the settings stand: keep waiting. A server that does not vouch for the
                        // settings is read in full now and then, for what it leaves out (units, rest length).
                        do { val changed = repository.awaitChange(CHANGE_WAIT_MS) } while (!changed && repository.settingsStand)
                        waitFailures = 0
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        // The refresh that follows says whether WorkoutApp can be reached. A wait that keeps failing
                        // while those reads succeed must not turn into asking about once a second.
                        waitFailures++
                        delay(unheldWaitDelayMs(waitFailures))
                    }
                }
            } finally {
                // Dimmed or gone; by now the wait above has ended.
                repository.screenLeft()
            }
        }
    }

    LaunchedEffect(pairingCode, lifecycleOwner, ambient) {
        if (ambient) return@LaunchedEffect
        codeOffline = false
        if (pairingCode == null) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(ON_SCREEN) {
            while (true) {
                // The API allows one status check every three seconds per address; stay under it.
                delay(PAIRING_POLL_MS)
                pairingChecking = true
                try {
                    val status = repository.pollPairing()
                    codeOffline = false
                    error = null
                    if (status.status == "approved") {
                        pairingCode = null
                        pairingExpiry = null
                        paired = true
                        message = "Connected."
                        // The refresh loop retries on its own, so a failed first read is not an approval failure.
                        try {
                            repository.refresh()
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: Exception) {
                            // Refresh loop handles retry cleanly.
                        }
                        return@repeatOnLifecycle
                    }
                    if (status.status == "expired") {
                        pairingCode = null
                        pairingExpiry = null
                        paired = false
                        message = "Code expired. Pair again."
                        return@repeatOnLifecycle
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (failure: Exception) {
                    if (offlineCodeExpired(failure, pairingExpiry, System.currentTimeMillis())) {
                        // Offline past its expiry the code can no longer be approved, so stop counting at zero.
                        // The pending pairing stays saved: if it was approved in time, the next launch online
                        // still collects it rather than leaving an unclaimed device behind.
                        pairingCode = null
                        pairingExpiry = null
                        error = null
                        message = "Code expired. Pair again."
                        return@repeatOnLifecycle
                    }
                    codeOffline = FailureText.isOutage(failure)
                    if (!codeOffline) error = FailureText.of(failure, "Couldn't check approval.")
                } finally {
                    pairingChecking = false
                }
            }
        }
    }

    // Confirmations such as "Set logged." acknowledge an action; a failed one stays up a little longer.
    LaunchedEffect(message) {
        if (message != null) {
            delay(MESSAGE_VISIBLE_MS)
            message = null
        }
    }

    LaunchedEffect(error) {
        if (error != null) {
            delay(NOTICE_VISIBLE_MS)
            error = null
        }
    }

    LaunchedEffect(refreshError) {
        if (refreshError != null) {
            delay(NOTICE_VISIBLE_MS)
            refreshError = null
        }
    }

    // A sync notice explains something that happened out of sight, so it stays until it has been on screen.
    LaunchedEffect(notice, lifecycleOwner, ambient) {
        // The dimmed screen lies over the notice while the app still counts as in front.
        if (notice == null || ambient) return@LaunchedEffect
        lifecycleOwner.lifecycle.repeatOnLifecycle(ON_SCREEN) {
            delay(NOTICE_VISIBLE_MS)
            repository.clearNotice()
        }
    }

    val current = storeState.snapshot
    val queuedCount = storeState.pending.size
    val shownMessage = notice ?: message
    val shownError = error ?: refreshError
    val offline = codeOffline || (unreachable && refreshFailures >= FAILURES_BEFORE_SAYING)
    val route = when {
        (current?.session?.active != true && current?.pendingFinish != true) && (!paired || pairingCode != null) -> Route.Pairing
        current?.conflictOperationId != null -> Route.Conflict(current)
        current?.pendingFinish == true -> Route.FinishPending
        current == null || !current.session.active -> Route.NoWorkout(upNext)
        else -> Route.Active(current)
    }

    WearWorkoutTheme {
        AppScaffold {
            AnimatedContent(
                targetState = route,
                transitionSpec = { fadeIn(tween(ROUTE_FADE_MS)) togetherWith fadeOut(tween(ROUTE_FADE_MS)) },
                contentKey = { it::class },
                label = "route"
            ) { screen ->
                when (screen) {
                    Route.Pairing -> PairingScreen(
                        code = pairingCode,
                        expiresAt = pairingExpiry,
                        nowEpochMs = nowEpochMs,
                        busy = busy || pairingChecking,
                        message = shownMessage,
                        error = shownError,
                        offline = offline,
                        onStartPairing = { startPairing("Waiting for approval.") }
                    )
                    is Route.Conflict -> ConflictReview(
                        snapshot = screen.snapshot,
                        operation = storeState.pending.firstOrNull { it.id == screen.snapshot.conflictOperationId },
                        unit = screen.snapshot.unit,
                        pairingRequired = !paired,
                        pairingCode = pairingCode,
                        pairingChecking = pairingChecking,
                        busy = busy,
                        message = shownMessage,
                        error = shownError,
                        onResolve = { keepWatch -> runAction { repository.resolveConflict(keepWatch) } },
                        onStartPairing = { startPairing(null) }
                    )
                    Route.FinishPending -> FinishPendingScreen(
                        queuedCount = queuedCount,
                        pairingRequired = !paired,
                        pairingCode = pairingCode,
                        pairingChecking = pairingChecking,
                        busy = busy,
                        message = shownMessage,
                        error = shownError,
                        offline = offline,
                        onSync = {
                            runAction {
                                val outcome = repository.syncPending()
                                if (outcome.offline) message = FailureText.OFFLINE
                            }
                        },
                        onStartPairing = { startPairing(null) },
                        onDisconnect = { runAction { repository.disconnect(); message = "Watch disconnected." } }
                    )
                    is Route.NoWorkout -> NoWorkoutScreen(
                        upNext = screen.upNext,
                        busy = busy,
                        message = shownMessage,
                        error = shownError,
                        offline = offline,
                        onStart = { next -> runAction { repository.startNext(next) } },
                        onJoin = {
                            runAction {
                                val joined = repository.refresh()
                                refreshFailures = 0
                                message = if (joined == null) "Still no workout." else null
                            }
                        },
                        onDisconnect = { runAction { repository.disconnect(); message = "Watch disconnected." } }
                    )
                    is Route.Active -> ActiveRoute(
                        active = screen.snapshot,
                        repository = repository,
                        nowEpochMs = nowEpochMs,
                        liveClock = !ambient,
                        queuedCount = queuedCount,
                        isPaired = paired,
                        pairingCode = pairingCode,
                        pairingChecking = pairingChecking,
                        busy = busy,
                        notificationsAllowed = notificationsAllowed,
                        offline = offline,
                        message = shownMessage,
                        error = shownError,
                        runAction = ::runAction,
                        setMessage = { message = it },
                        clearError = { error = null },
                        report = ::report,
                        onStartPairing = { startPairing("Waiting for approval.") },
                        onEnableNotifications = onEnableNotifications
                    )
                }
            }
        }
        // Drawn over the screen rather than instead of it, so a half-entered set is still there on waking.
        if (ambient) AmbientScreen(current, effectiveRootNowMs)
    }
}

@Composable
private fun ActiveRoute(
    active: WorkoutSnapshot,
    repository: WorkoutRepository,
    nowEpochMs: Long,
    liveClock: Boolean,
    queuedCount: Int,
    isPaired: Boolean,
    pairingCode: String?,
    pairingChecking: Boolean,
    busy: Boolean,
    notificationsAllowed: Boolean,
    offline: Boolean,
    message: String?,
    error: String?,
    runAction: (suspend () -> Unit) -> Unit,
    setMessage: (String?) -> Unit,
    clearError: () -> Unit,
    report: (Exception) -> Unit,
    onStartPairing: () -> Unit,
    onEnableNotifications: () -> Unit
) {
    val scope = rememberCoroutineScope()
    // Edits run off the main thread (`WorkoutRepository.writes`), in tap order; the screen follows the
    // store's state as each lands.
    suspend fun <T> write(edit: () -> T): T = withContext(repository.writes) { edit() }
    fun writeLater(edit: () -> Unit) {
        scope.launch { runCatching { write(edit) } }
    }
    fun runRestChange(change: () -> Unit) {
        clearError()
        scope.launch {
            try {
                write(change)
            } catch (failure: CancellationException) {
                throw failure
            } catch (failure: Exception) {
                report(failure)
            }
        }
    }

    ActiveWorkoutScreen(
        snapshot = active,
        nowEpochMs = nowEpochMs,
        liveClock = liveClock,
        queuedCount = queuedCount,
        pairingRequired = !isPaired,
        pairingCode = pairingCode,
        pairingChecking = pairingChecking,
        busy = busy,
        notificationsAllowed = notificationsAllowed,
        offline = offline,
        message = message,
        error = error,
        onCompleteSet = { reps, load, rir, durationSeconds ->
            val model = activeSetModel(active)
            model.set?.let { set ->
                runAction { write { repository.logSet(model.exercise.id, set.id, reps, load, rir, durationSeconds) }; setMessage("Set logged.") }
            }
        },
        onSaveSetDraft = { reps, load, rir, durationSeconds ->
            val model = activeSetModel(active)
            model.set?.let { set ->
                writeLater { repository.saveSetDraft(model.exercise.id, set.id, reps, load, rir, durationSeconds) }
            }
        },
        onSetTimerChanged = { setId, timer -> writeLater { repository.saveSetTimer(setId, timer) } },
        onCountdownFinished = repository::claimSetTimerAlert,
        onRestExpired = repository::claimRestAlert,
        onUndoLastSet = { runAction { write { repository.undoLastSet() }; setMessage("Set undone. Log it again when ready.") } },
        onExtendRest = { runRestChange { repository.extendRest(REST_ADJUST_SECONDS) } },
        onShortenRest = { runRestChange { repository.shortenRest(REST_ADJUST_SECONDS) } },
        onSkipRest = { runRestChange { repository.skipRest() } },
        onPauseResume = {
            val pausing = active.session.pausedAt == null
            runAction {
                write { if (pausing) repository.pause() else repository.resume() }
                setMessage(if (pausing) "Workout paused." else "Workout resumed.")
            }
        },
        onFinish = { runAction { write { repository.finish() } } },
        onSelectExercise = { id -> writeLater { repository.selectExercise(id) } },
        onRetrySync = { runAction { setMessage(syncResultMessage(repository.syncPending())) } },
        onStartPairing = onStartPairing,
        onDisconnect = { runAction { repository.disconnect(); setMessage("Watch disconnected.") } },
        onEnableNotifications = onEnableNotifications
    )
}

/** Top-level destinations; each carries the snapshot it was chosen from so a fading-out screen never reads a newer, incompatible one. */
private sealed interface Route {
    data object Pairing : Route
    data class Conflict(val snapshot: WorkoutSnapshot) : Route
    data object FinishPending : Route
    data class NoWorkout(val upNext: UpNext?) : Route
    data class Active(val snapshot: WorkoutSnapshot) : Route
}

/** Says what a manual sync actually did, so work that is still queued is never reported as checked. */
internal fun syncResultMessage(outcome: SyncOutcome): String = when {
    outcome.needsPairing -> outcome.message ?: "Pair this watch again to sync saved changes."
    outcome.sessionExpired -> "Pair this watch again to sync saved changes."
    outcome.conflict -> "WorkoutApp changed this workout. Review both versions before syncing."
    outcome.offline -> FailureText.OFFLINE
    outcome.pending -> outcome.message ?: "Changes are still waiting to sync."
    outcome.finished -> "Workout saved in WorkoutApp."
    else -> "All changes synced."
}

/**
 * From when what belongs to a visible page runs: the live seconds, the wait for the phone's changes, a notice's time
 * on screen. A watch can wake with the app in view but not resumed until its crown is pressed, so waiting for RESUMED
 * left a countdown standing still in front of the lifter. A screen that goes off stops the app, which is below this,
 * and the dimmed always-on screen is told apart by its own signal.
 */
internal val ON_SCREEN = Lifecycle.State.STARTED

/** Each rest tap moves the countdown by this much, matching the phone and Android notification. */
private const val REST_ADJUST_SECONDS = 30
private const val CHANGE_WAIT_MS = 30_000L
private const val UNHELD_REFRESH_INTERVAL_MS = 2_000L
private const val UNPAIRED_CHECK_INTERVAL_MS = 5_000L
/** How long to leave a WorkoutApp that did not answer: briefly after one lost request, longer once it keeps failing. */
/** The pause after the held wait failed [failures] times in a row: short at first, then every 30 s. */
internal fun unheldWaitDelayMs(failures: Int): Long = when {
    failures <= 1 -> UNHELD_REFRESH_INTERVAL_MS
    failures == 2 -> 10_000L
    else -> 30_000L
}

internal fun failedRefreshDelayMs(failures: Int): Long = when {
    failures <= 1 -> 1_000L
    failures == 2 -> 4_000L
    else -> 10_000L
}

private const val FAILURES_BEFORE_SAYING = 2
private const val PAIRING_POLL_MS = 4_000L
private const val MESSAGE_VISIBLE_MS = 5_000L
private const val NOTICE_VISIBLE_MS = 8_000L
private const val ROUTE_FADE_MS = 240
