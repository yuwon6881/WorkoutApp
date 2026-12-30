package com.workoutapp.wear.data

import android.content.Context
import android.os.SystemClock
import com.google.gson.Gson
import com.google.gson.JsonObject
import com.workoutapp.wear.service.WorkoutOngoingService
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * The watch's single entry point to the live workout. Logging is local-first: every edit is written
 * to the store with its projected result before any request, then replayed in order. The watch joins the
 * workout running in WorkoutApp or starts the next planned one; editing exercises and discarding stay on
 * the phone.
 */
class WorkoutRepository internal constructor(context: Context, apiOrigin: String = com.workoutapp.wear.BuildConfig.API_BASE_URL) {
    private val application = context.applicationContext
    val store = WorkoutStore.get(application)
    val secureStore = SecureTokenStore(application)
    private val api = WorkoutApi(apiOrigin, secureStore)
    private val sync = WorkoutSyncCoordinator(application, store, api)
    private val dispatcher = SyncDispatcher(application) { syncPending() }
    private val gson: Gson = WearGson
    private val focusScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /**
     * Where the screen's taps run their edits: each writes SQLite and serialises the session, too slow
     * for the frame it was tapped in. One at a time, so taps apply in the order they were made.
     */
    val writes: CoroutineDispatcher = Dispatchers.IO.limitedParallelism(1)
    @Volatile private var focusJob: Job? = null
    /** The focus the live check last sent, so it is sent once rather than on every check. */
    @Volatile private var focusTried: Pair<String, String>? = null
    @Volatile private var readAtMs = 0L
    private val pace = SendPace()
    /** The settings tag of the last full read; see [ActiveWorkoutResponse.settings]. */
    @Volatile private var readSettings: String? = null
    private val changes = ChangeWaiter(
        store, api,
        knownSettings = { readSettings },
        unread = { store.readSnapshot() == null && upNext.value == null },
        nextSendAtMs = ::nextSendAtMs,
        onResponse = { readAtMs = SystemClock.elapsedRealtime() },
        onFocusChanged = { sessionId, exerciseId, updatedAt -> applyRemoteFocus(sessionId, exerciseId, updatedAt) },
        onLocalFocusAhead = { sessionId, exerciseId, updatedAt ->
            // Sent once per focus: a refusal or a lost answer is not retried on every live check.
            if (isPaired() && focusTried != exerciseId to updatedAt) {
                focusTried = exerciseId to updatedAt
                settleFocus(sessionId, exerciseId, updatedAt, api.setFocus(sessionId, exerciseId, updatedAt))
            }
        }
    ) { showChanged(it) }

    private val gate = SyncGate()
    private val starter = WorkoutStarter()

    /** What to offer while no workout is open; null until WorkoutApp has said. */
    val upNext: StateFlow<UpNext?> get() = starter.upNext

    val state: StateFlow<StoreState> get() = store.state
    val notice: StateFlow<String?> get() = store.notice

    fun cached(): WorkoutSnapshot? = store.readSnapshot()

    fun saveSetTimer(setId: String, timer: SetTimerSnapshot) {
        val saved = store.update { snapshot, _ ->
            if (snapshot?.session?.active != true || snapshot.pendingFinish ||
                snapshot.session.exercises.none { e -> e.sets.any { it.id == setId && !it.done } }) snapshot
            else snapshot.copy(setTimers = snapshot.setTimers.orEmpty() + (setId to timer))
        }
        // The ongoing service pulses at the end of a countdown when the screen is off, so it re-reads timers.
        if (saved?.setTimers?.get(setId) == timer) WorkoutOngoingService.update(application, saved.session.name)
    }

    /** True for the one caller that ends this countdown run and should give its pulse. */
    fun claimSetTimerAlert(setId: String, startedAt: Long): Boolean = store.claimSetTimerAlert(setId, startedAt)

    /** True for the one caller that ends this rest generation and should give its pulse. */
    fun claimRestAlert(generation: String): Boolean = store.claimRestAlert(generation)

    fun isPaired(): Boolean = secureStore.isDevicePaired() && secureStore.pendingPairing() == null

    /** True when WorkoutApp answered within the last [ms], so a second reader can skip its turn. */
    fun readWithin(ms: Long): Boolean = readAtMs > 0L && SystemClock.elapsedRealtime() - readAtMs < ms

    /** See [ChangeWaiter.await]. Outside the gate on purpose: a set logged meanwhile must not queue behind the wait. */
    suspend fun awaitChange(maxMs: Long): Boolean {
        val changed = changes.await(maxMs)
        if (!changed) realignRest()
        return changed
    }

    /** True when the last wait also confirmed the settings, so a quiet workout needs no separate read. */
    val settingsStand: Boolean get() = changes.settingsStand

    /** A refused queue waits out its pace; one held for review or for pairing waits for the lifter. */
    private fun nextSendAtMs(): Long =
        if (store.readSnapshot()?.conflictOperationId != null || !isPaired()) Long.MAX_VALUE else pace.nextAtMs

    /** Places a counting rest on this watch's clock afresh, as its measurement against the server's improves. */
    private fun realignRest() {
        var moved = false
        val next = store.update { local, pending ->
            moved = false
            if (local?.restEndsAtEpochMs == null || local.session.rest?.generation != local.restGeneration) return@update local
            val deadline = RestSync.forAdoption(local, local.session, pending, System.currentTimeMillis()).deadlineMs
            moved = deadline != null && deadline != local.restEndsAtEpochMs
            if (moved) local.copy(restEndsAtEpochMs = deadline) else local
        }
        if (moved && next != null) WorkoutOngoingService.startRest(application, next.session.name)
    }

    /** True while the screen is already waiting on WorkoutApp, so the background service need not. */
    val isAwaitingChange: Boolean get() = changes.isWaiting

    /** Starts the next workout and shows it; needs a connection. Joins the workout already open, if there is one. */
    suspend fun startNext(workout: NextWorkout): WorkoutSnapshot? = starter.start(
        workout, ask = api::start, take = { answer -> gate.withLock { adopt(answer) } }, read = ::refresh
    )

    /** Sends what is queued, then reads the live workout. */
    suspend fun refresh(): WorkoutSnapshot? =
        gate.readAround(prepare = ::sendBeforeRead, read = ::readActive, otherwise = store::readSnapshot, take = ::adopt)

    /** False when the watch's own copy is what to show: not paired, held for review, or finished here. */
    private suspend fun sendBeforeRead(): Boolean {
        if (!isPaired()) return false
        if (store.pendingOperations().isEmpty()) return true
        val outcome = if (pace.isDue) syncLocked() else null
        val local = store.readSnapshot()
        if (!isPaired() || local?.conflictOperationId != null) return false
        // Before the finish is looked at: a finished workout that cannot be sent is offline like any other.
        if (outcome?.offline == true) throw java.io.IOException("offline")
        return local?.pendingFinish != true || store.pendingOperations().isEmpty()
    }

    private suspend fun readActive(current: () -> Boolean): ActiveWorkoutResponse = try {
        api.active().also { readAtMs = SystemClock.elapsedRealtime() }
    } catch (failure: ApiFailure) {
        // A refusal of a session that was disconnected meanwhile says nothing about the one that replaced it.
        if (failure.statusCode == 401 && current()) secureStore.clearDeviceSession()
        throw failure
    }

    /** Shows a workout another device just changed. The account's own settings are read by the next [refresh]. */
    private suspend fun showChanged(session: WorkoutSession) = gate.withLock change@{
        val local = store.readSnapshot() ?: return@change
        if (local.session.id != session.id || session.revision <= local.session.revision || local.conflictOperationId != null) return@change
        adopt(ActiveWorkoutResponse(local.unit, local.defaultRestSeconds, local.trackRir, session, settings = readSettings))
    }

    /**
     * Takes the server's live workout while keeping queued edits and watch-only state (rest, current exercise).
     * An unchanged answer is taken in too: the screen may have lost the workout since (a disconnect, then
     * pairing again), and a rest is placed on this watch's clock afresh as its measurement improves.
     */
    private fun adopt(active: ActiveWorkoutResponse): WorkoutSnapshot? {
        gate.moved()
        readSettings = active.settings
        val remote = active.session
        val before = store.readSnapshot()
        var pushOfflineFocus: Triple<String, String, String>? = null
        val next = store.update { local, pending ->
            pushOfflineFocus = null
            val ownEdits = local != null && (pending.any { it.sessionId == local.session.id } || local.conflictOperationId != null)
            when {
                // Edits that could not be sent stay visible until a later sync settles them.
                ownEdits && remote?.id != local?.session?.id -> local
                remote == null -> null
                local?.session?.id == remote.id -> {
                    val nowMs = System.currentTimeMillis()
                    val rest = RestSync.forAdoption(local, remote, pending, nowMs)
                    val projected = SessionProjection.project(remote, pending, local.session)
                    val timers = reconcileAdoptedTimers(local, projected, nowMs)
                    val lastLogged = local.lastLoggedSetId?.takeIf { id ->
                        projected.exercises.any { e -> e.sets.any { it.id == id && it.done } }
                    }
                    val focus = FocusPolicy.resolveAdoptedFocus(local, projected, remote) { firstIncomplete(remote) }
                    if (focus.pushLocalToServer && focus.exerciseId != null && focus.updatedAt != null) {
                        pushOfflineFocus = Triple(remote.id, focus.exerciseId, focus.updatedAt)
                    }

                    local.copy(
                        session = projected,
                        unit = active.unit,
                        defaultRestSeconds = active.restSeconds,
                        trackRir = active.trackRir != false,
                        activeExerciseId = focus.exerciseId,
                        activeExerciseUpdatedAt = focus.updatedAt,
                        pendingFinish = pending.any { it.sessionId == remote.id && it.type == "finish" },
                        restEndsAtEpochMs = rest.deadlineMs,
                        restGeneration = rest.generation,
                        pausedRestRemainingMs = rest.pausedRemainingMs,
                        restDurationMs = rest.durationMs,
                        lastLoggedSetId = lastLogged,
                        setTimers = timers
                    )
                }
                else -> {
                    val rest = remoteRestState(remote.rest)
                    val remoteFocusId = remote.activeExerciseId?.takeIf { id -> remote.exercises.any { it.id == id } }

                    WorkoutSnapshot(
                        session = remote,
                        unit = active.unit,
                        defaultRestSeconds = active.restSeconds,
                        trackRir = active.trackRir != false,
                        activeExerciseId = remoteFocusId?.let { FocusPolicy.shownFor(remote, it) } ?: firstIncomplete(remote),
                        activeExerciseUpdatedAt = if (remoteFocusId != null) remote.activeExerciseUpdatedAt else null,
                        restEndsAtEpochMs = rest.deadlineMs,
                        restGeneration = rest.generation,
                        pausedRestRemainingMs = rest.pausedRemainingMs,
                        restDurationMs = rest.durationMs
                    )
                }
            }
        }
        pushOfflineFocus?.let { (sessionId, exerciseId, occurredAt) ->
            if (next != null && next.session.active && !next.pendingFinish) {
                pushFocusAsync(sessionId, exerciseId, occurredAt)
            }
        }
        starter.heard(active)
        if (next == null) WorkoutOngoingService.stop(application)
        // Read every couple of seconds: an answer that changes nothing leaves the notification and alerts alone.
        else if (next == before && WorkoutOngoingService.isRunning) return next
        else if (next.session.active || next.pendingFinish) {
            if (next.restEndsAtEpochMs != null) WorkoutOngoingService.startRest(application, next.session.name)
            else WorkoutOngoingService.start(application, next.session.name)
        }
        return next
    }

    /** The screen is on: a workout left alone for so long that it was no longer asked about is followed again. */
    fun screenSeen() = WorkoutOngoingService.screenSeen()

    /** The screen dimmed or went off, so following the workout is the background service's again. */
    fun screenLeft() = WorkoutOngoingService.screenLeft()

    /** Call with the app on screen. */
    fun resumeBackgroundTracking() {
        val snapshot = store.readSnapshot() ?: return
        if (!snapshot.session.active && !snapshot.pendingFinish) return
        WorkoutOngoingService.showAgain(application, snapshot.session.name)
    }

    suspend fun beginPairing(): PairingStart {
        starter.forget()
        val pairing = api.startPairing()
        secureStore.savePendingPairing(pairing.pairingId, pairing.code, pairing.expiresAt)
        return pairing
    }

    suspend fun pollPairing(): PairingStatus {
        val pairing = secureStore.pendingPairing() ?: throw IllegalStateException("Start pairing again on your watch.")
        val status = try {
            api.pairingStatus(pairing.first)
        } catch (gone: ApiFailure) {
            // Starting any pairing sweeps expired rows, so a code left on screen can be deleted
            // server-side (404). It can never be approved, so treat it exactly like an expired one
            // instead of polling a pairing that no longer exists.
            if (gone.statusCode != 404) throw gone
            PairingStatus("expired", pairing.third)
        }
        if (status.status == "approved") {
            secureStore.markPaired()
            secureStore.clearPendingPairing()
            dispatcher.sendNow()
        }
        if (status.status == "expired") {
            secureStore.clearDeviceSession()
            secureStore.clearPendingPairing()
        }
        return status
    }

    /** Logs reps for an ordinary set, or seconds (and no reps) for a timed hold. */
    fun logSet(exerciseId: String, setId: String, reps: Int?, displayWeight: Double?, rir: String?, durationSeconds: Int? = null) =
        retryOnRace { logSetOnce(exerciseId, setId, reps, displayWeight, rir, durationSeconds) }

    /**
     * Syncs an unlogged draft edit (load, reps, RIR, or duration) for either a working set or a
     * warm-up set back to WorkoutApp so typing or stepping on the watch mirrors onto the phone too.
     */
    fun saveSetDraft(exerciseId: String, setId: String, reps: Int?, displayWeight: Double?, rir: String?, durationSeconds: Int? = null) =
        retryOnRace { saveSetDraftOnce(exerciseId, setId, reps, displayWeight, rir, durationSeconds) }

    private fun saveSetDraftOnce(exerciseId: String, setId: String, reps: Int?, displayWeight: Double?, rir: String?, durationSeconds: Int?) {
        val snapshot = store.readSnapshot() ?: return
        if (!snapshot.session.active || snapshot.session.pausedAt != null || snapshot.pendingFinish || snapshot.conflictOperationId != null) return
        val exercise = snapshot.session.exercises.firstOrNull { it.id == exerciseId } ?: return
        val set = exercise.sets.firstOrNull { it.id == setId } ?: return
        if (set.done) return
        if (displayWeight != null && (!displayWeight.isFinite() || displayWeight < 0 || displayWeight > com.workoutapp.wear.ui.LoadEntry.maxLoad(snapshot.unit) + 1e-9)) return
        val setIndex = exercise.sets.indexOfFirst { it.id == set.id }
        val isWarmup = set.warmup || (setIndex >= 0 && exercise.prescription.getOrNull(setIndex)?.warmup == true)
        val timed = exercise.trackingMode == "duration"
        val weightKg = resolveCanonicalWeightKg(snapshot, exercise, set, setIndex, isWarmup, displayWeight)
        val nextReps = if (timed) null else reps?.takeIf { it in 1..1000 } ?: set.reps
        val nextDuration = if (timed) durationSeconds?.takeIf { it in 1..MAX_SET_SECONDS } else null
        val (actualRir, nextRpe) = if (timed) null to null else RirPolicy.effort(set, rir, isWarmup, snapshot.trackRir)
        val sameWeight = if (weightKg == null || set.weightKg == null) weightKg == set.weightKg else kotlin.math.abs(weightKg - set.weightKg) < 1e-6
        if (sameWeight && nextReps == set.reps && nextDuration == set.durationSeconds && nextRpe == set.rpe && actualRir == set.rir) return
        queueDraftSetPatch(snapshot, exercise, set, SetPatch(weightKg, nextReps, nextDuration, nextRpe, actualRir, false))
    }

    private fun logSetOnce(exerciseId: String, setId: String, reps: Int?, displayWeight: Double?, rir: String?, durationSeconds: Int?) {
        if (durationSeconds == null) require(reps != null && reps in 1..1000) { "Enter between 1 and 1000 reps." }
        else require(durationSeconds in 1..MAX_SET_SECONDS) { "Enter a time between 1 second and 2 hours." }
        require(displayWeight == null || (displayWeight.isFinite() && displayWeight >= 0)) { "Load cannot be negative." }
        val snapshot = requireSnapshot()
        require(displayWeight == null || displayWeight <= com.workoutapp.wear.ui.LoadEntry.maxLoad(snapshot.unit) + 1e-9) { "Load exceeds the maximum allowed weight." }
        check(snapshot.session.active && snapshot.session.pausedAt == null && !snapshot.pendingFinish) { "Resume the workout before logging a set." }
        val exercise = snapshot.session.exercises.firstOrNull { it.id == exerciseId } ?: error("This exercise is no longer in the workout.")
        val set = exercise.sets.firstOrNull { it.id == setId } ?: error("This set is no longer in the workout.")
        val setIndex = exercise.sets.indexOfFirst { it.id == set.id }
        val isWarmup = set.warmup || (setIndex >= 0 && exercise.prescription.getOrNull(setIndex)?.warmup == true)
        val weightKg = resolveCanonicalWeightKg(snapshot, exercise, set, setIndex, isWarmup, displayWeight)
        val timed = durationSeconds != null
        val (actualRir, rpe) = if (timed) null to null else RirPolicy.effort(set, rir, isWarmup, snapshot.trackRir)
        val patch = SetPatch(weightKg, if (timed) null else reps, durationSeconds, rpe, actualRir, true)
        queueSetPatch(snapshot, exercise, set, patch)
    }

    /** Takes back the last set logged on this watch: it returns to the set page with its values kept. */
    fun undoLastSet() = retryOnRace { undoLastSetOnce() }

    private fun undoLastSetOnce() {
        val snapshot = requireSnapshot()
        check(snapshot.session.active && snapshot.session.pausedAt == null && !snapshot.pendingFinish) { "Resume the workout before changing a set." }
        val setId = snapshot.lastLoggedSetId ?: error("There is no set from this watch to undo.")
        val exercise = snapshot.session.exercises.firstOrNull { row -> row.sets.any { it.id == setId } }
            ?: error("That set is no longer in the workout.")
        val set = exercise.sets.first { it.id == setId }
        check(set.done) { "That set is no longer logged." }
        queueSetPatch(snapshot, exercise, set, SetPatch(set.weightKg, set.reps, set.durationSeconds, set.rpe, set.rir, false))
    }

    fun pause() = changePauseState(true)
    fun resume() = changePauseState(false)

    fun finish() = retryOnRace { finishOnce() }

    private fun finishOnce() {
        val snapshot = requireSnapshot()
        check(snapshot.session.active && !snapshot.pendingFinish) { "This workout is already finished on the watch." }
        // WorkoutApp only saves a workout with at least one completed working set; queueing one
        // without would sit unsendable on the watch. Unlogged sets are simply left out.
        check(hasLoggedWorkingSet(snapshot.session)) { "Log at least one working set before finishing." }
        val finishedAt = workoutEventInstant(ServerClock.now(), snapshot.session).toString()
        val mutationId = UUID.randomUUID().toString()
        val request = JsonObject().apply {
            addProperty("revision", snapshot.session.revision)
            addProperty("mutationId", mutationId)
            addProperty("finishedAt", finishedAt)
        }
        val locallyFinished = snapshot.copy(
            session = snapshot.session.copy(active = false, finishedAt = finishedAt),
            restEndsAtEpochMs = null,
            restGeneration = null,
            pausedRestRemainingMs = null,
            restDurationMs = null,
            pendingFinish = true,
            lastLoggedSetId = null,
            setTimers = emptyMap()
        )
        store.enqueueIfCurrent(snapshot, locallyFinished, PendingOperation(
            sequence = 0,
            id = mutationId,
            type = "finish",
            sessionId = snapshot.session.id,
            revision = snapshot.session.revision,
            requestJson = request.toString(),
            baselineJson = gson.toJson(snapshot.session),
            createdAt = finishedAt,
            attempted = false
        ))
        WorkoutOngoingService.update(application, snapshot.session.name)
        dispatcher.sendNow()
    }

    /** The server's rest as the watch holds it; an ended or idle rest leaves nothing to count. */
    private fun remoteRestState(rest: SessionRest?): RestSyncState = RestSync.fromServer(rest, System.currentTimeMillis())

    fun extendRest(seconds: Int = 30): WorkoutSnapshot? = retryOnRace { extendRestOnce(seconds) }

    private fun extendRestOnce(seconds: Int): WorkoutSnapshot? {
        val snapshot = store.readSnapshot() ?: return null
        val endsAt = snapshot.restEndsAtEpochMs
        // With no deadline there is no rest to add to: a skip or the phone ended it just before this tap.
        if (!snapshot.session.active || snapshot.session.pausedAt != null || snapshot.pendingFinish || seconds <= 0 || endsAt == null) return snapshot
        val now = System.currentTimeMillis()
        val occurredAt = workoutEventInstant(Instant.ofEpochMilli(ServerClock.toServer(now)), snapshot.session).toString()
        val gen = UUID.randomUUID().toString()
        val mutationId = UUID.randomUUID().toString()
        val expectedGen = snapshot.restGeneration ?: snapshot.session.rest?.generation
        val request = JsonObject().apply {
            addProperty("revision", snapshot.session.revision)
            addProperty("mutationId", mutationId)
            addProperty("action", "extend")
            addProperty("seconds", seconds)
            addProperty("generation", gen)
            addProperty("originDeviceId", secureStore.deviceId())
            addProperty("occurredAt", occurredAt)
            SyncMergePolicy.addExpectedGeneration(this, expectedGen)
        }
        val nextDeadline = endsAt.coerceAtLeast(now) + seconds * 1_000L
        val priorDuration = snapshot.restDurationMs?.takeIf { endsAt > now }
        val nextDuration = RestPolicy.extendedLength(priorDuration, nextDeadline - now)
        val nextSession = snapshot.session.copy(
            rest = SessionRest(
                generation = gen,
                status = "running",
                deadlineUtc = Instant.ofEpochMilli(ServerClock.toServer(nextDeadline)).toString(),
                pausedRemainingMs = 0,
                durationMs = nextDuration,
                originDeviceId = secureStore.deviceId()
            )
        )
        val next = snapshot.copy(
            session = nextSession,
            restEndsAtEpochMs = nextDeadline,
            restDurationMs = nextDuration,
            restGeneration = gen,
            alertedRestGeneration = null,
            pausedRestRemainingMs = null
        )
        store.enqueueIfCurrent(snapshot, next, PendingOperation(0, mutationId, "rest", snapshot.session.id, null, snapshot.session.revision,
            request.toString(), gson.toJson(snapshot.session), Instant.now().toString(), false))
        WorkoutOngoingService.startRest(application, next.session.name)
        dispatcher.sendNow()
        return next
    }

    /** Takes time off a running rest; cutting past zero ends the rest, as the server does. */
    fun shortenRest(seconds: Int = 30): WorkoutSnapshot? = retryOnRace { shortenRestOnce(seconds) }

    private fun shortenRestOnce(seconds: Int): WorkoutSnapshot? {
        val snapshot = store.readSnapshot() ?: return null
        val endsAt = snapshot.restEndsAtEpochMs
        if (!snapshot.session.active || snapshot.session.pausedAt != null || snapshot.pendingFinish || seconds <= 0 || endsAt == null) return snapshot
        val now = System.currentTimeMillis()
        val occurredAt = workoutEventInstant(Instant.ofEpochMilli(ServerClock.toServer(now)), snapshot.session).toString()
        val shortened = RestPolicy.shortenedDeadline(endsAt, seconds, now)
        val gen = if (shortened == null) null else UUID.randomUUID().toString()
        val mutationId = UUID.randomUUID().toString()
        val expectedGen = snapshot.restGeneration ?: snapshot.session.rest?.generation
        val request = JsonObject().apply {
            addProperty("revision", snapshot.session.revision)
            addProperty("mutationId", mutationId)
            addProperty("action", "shorten")
            addProperty("seconds", seconds)
            // An ended rest carries no generation, matching the server clearing it.
            addProperty("generation", gen ?: UUID.randomUUID().toString())
            addProperty("originDeviceId", secureStore.deviceId())
            addProperty("occurredAt", occurredAt)
            SyncMergePolicy.addExpectedGeneration(this, expectedGen)
        }
        val nextDuration = if (shortened == null) null else snapshot.restDurationMs
        val nextSession = snapshot.session.copy(
            rest = if (shortened == null) SessionRest(generation = null, status = "idle")
            else SessionRest(
                generation = gen,
                status = "running",
                deadlineUtc = Instant.ofEpochMilli(ServerClock.toServer(shortened)).toString(),
                pausedRemainingMs = 0,
                durationMs = nextDuration,
                originDeviceId = secureStore.deviceId()
            )
        )
        val next = snapshot.copy(
            session = nextSession,
            restEndsAtEpochMs = shortened,
            restDurationMs = nextDuration,
            restGeneration = gen,
            alertedRestGeneration = null,
            pausedRestRemainingMs = null
        )
        store.enqueueIfCurrent(snapshot, next, PendingOperation(0, mutationId, "rest", snapshot.session.id, null, snapshot.session.revision,
            request.toString(), gson.toJson(snapshot.session), Instant.now().toString(), false))
        if (shortened != null) WorkoutOngoingService.startRest(application, next.session.name)
        else WorkoutOngoingService.update(application, next.session.name)
        dispatcher.sendNow()
        return next
    }

    fun skipRest(): WorkoutSnapshot? = retryOnRace { skipRestOnce() }

    private fun skipRestOnce(): WorkoutSnapshot? {
        val snapshot = store.readSnapshot() ?: return null
        if (!snapshot.session.active || snapshot.pendingFinish) return snapshot
        // Nothing to skip: sending one would only move the workout's revision.
        if (snapshot.restEndsAtEpochMs == null && snapshot.pausedRestRemainingMs == null) return snapshot
        val gen = UUID.randomUUID().toString()
        val mutationId = UUID.randomUUID().toString()
        val occurredAt = workoutEventInstant(ServerClock.now(), snapshot.session).toString()
        val expectedGen = snapshot.restGeneration ?: snapshot.session.rest?.generation
        val request = JsonObject().apply {
            addProperty("revision", snapshot.session.revision)
            addProperty("mutationId", mutationId)
            addProperty("action", "skip")
            addProperty("generation", gen)
            addProperty("originDeviceId", secureStore.deviceId())
            addProperty("occurredAt", occurredAt)
            SyncMergePolicy.addExpectedGeneration(this, expectedGen)
        }
        val next = snapshot.copy(
            session = snapshot.session.copy(rest = SessionRest(generation = null, status = "idle")),
            restEndsAtEpochMs = null,
            restDurationMs = null,
            restGeneration = null,
            pausedRestRemainingMs = null,
            alertedRestGeneration = null
        )
        store.enqueueIfCurrent(snapshot, next, PendingOperation(0, mutationId, "rest", snapshot.session.id, null, snapshot.session.revision,
            request.toString(), gson.toJson(snapshot.session), Instant.now().toString(), false))
        WorkoutOngoingService.update(application, next.session.name)
        dispatcher.sendNow()
        return next
    }

    fun selectExercise(exerciseId: String) {
        var pushed: Triple<String, String, String>? = null
        store.update { snapshot, _ ->
            pushed = null
            if (snapshot == null || !snapshot.session.active || snapshot.pendingFinish) return@update snapshot
            if (snapshot.session.exercises.none { it.id == exerciseId }) return@update snapshot
            val occurredAt = FocusPolicy.nowStamp()
            pushed = Triple(snapshot.session.id, exerciseId, occurredAt)
            snapshot.copy(activeExerciseId = exerciseId, activeExerciseUpdatedAt = occurredAt)
        }
        pushed?.let { (sessionId, id, at) -> pushFocusAsync(sessionId, id, at) }
    }

    private fun applyRemoteFocus(sessionId: String, exerciseId: String, updatedAt: String) {
        store.update { local, _ ->
            if (local == null || local.session.id != sessionId) return@update local
            if (!FocusPolicy.isNewerFocus(updatedAt, local.activeExerciseUpdatedAt)) return@update local
            if (local.session.exercises.none { it.id == exerciseId }) return@update local
            local.copy(
                activeExerciseId = FocusPolicy.shownFor(local.session, exerciseId),
                activeExerciseUpdatedAt = updatedAt,
                session = local.session.copy(activeExerciseId = exerciseId, activeExerciseUpdatedAt = updatedAt)
            )
        }
    }

    private fun pushFocusAsync(sessionId: String, exerciseId: String, occurredAt: String) {
        if (!isPaired()) return
        focusJob?.cancel()
        focusJob = focusScope.launch {
            val response = runCatching { api.setFocus(sessionId, exerciseId, occurredAt) }.getOrNull() ?: return@launch
            settleFocus(sessionId, exerciseId, occurredAt, response)
        }
    }

    private fun settleFocus(sessionId: String, sentId: String, sentAt: String, response: WorkoutFocusResponse) {
        store.update { local, _ -> FocusPolicy.settleSent(local, sessionId, sentId, sentAt, response) ?: local }
    }

    fun clearNotice() = store.clearNotice()

    /** True once per install, so opening a workout asks for notifications without nagging. */
    fun claimNotificationPrompt(): Boolean = store.claimNotificationPrompt()

    /** [fromWorker] when the background work sends: it retries with its own backoff, see [SyncDispatcher.retryingInWorker]. */
    suspend fun syncPending(fromWorker: Boolean = false): SyncOutcome = gate.withLock {
        syncLocked(fromWorker).also { outcome ->
            if (outcome.retryable) {
                if (fromWorker) dispatcher.retryingInWorker() else dispatcher.ensureRetry()
            }
        }
    }

    private suspend fun syncLocked(fromWorker: Boolean = false): SyncOutcome {
        if (store.pendingOperations().isNotEmpty() && !isPaired()) {
            return SyncOutcome(pending = true, needsPairing = true, message = "Pair this watch again to sync saved changes.")
        }
        if (store.pendingOperations().isNotEmpty()) gate.moved()
        val outcome = sync.syncPending()
        pace.record(outcome)
        if (outcome.sessionExpired) secureStore.clearDeviceSession()
        if (!outcome.pending) dispatcher.markSettled(fromWorker)
        return outcome
    }

    suspend fun resolveConflict(keepWatchValue: Boolean) {
        gate.withLock {
            gate.moved()
            sync.resolveConflict(keepWatchValue)
            val outcome = syncLocked()
            if (outcome.retryable) dispatcher.ensureRetry()
        }
    }

    /** Behind the gate, so a refresh already on the wire cannot bring the workout back after it is cleared. */
    suspend fun disconnect() = gate.withLock {
        check(store.pendingOperations().isEmpty()) { "Sync or review pending workout changes before disconnecting this watch." }
        gate.moved()
        // The watch stays paired until WorkoutApp has revoked its session, so a lost or offline watch
        // never leaves a live session behind; offline, the lifter is told why rather than shown a socket error.
        try {
            api.revoke()
        } catch (failure: ApiFailure) {
            if (failure.statusCode != 401) throw failure
        } catch (offline: java.io.IOException) {
            throw IllegalStateException("Can't disconnect while offline.", offline)
        }
        secureStore.clearDeviceSession()
        secureStore.clearPendingPairing()
        store.clearAll()
        starter.forget()
        WorkoutOngoingService.stop(application)
    }

    private fun changePauseState(pause: Boolean) = retryOnRace { changePauseStateOnce(pause) }

    private fun changePauseStateOnce(pause: Boolean) {
        val snapshot = requireSnapshot()
        check(snapshot.session.active && !snapshot.pendingFinish) { "This workout is already finished." }
        check(if (pause) snapshot.session.pausedAt == null else snapshot.session.pausedAt != null) {
            if (pause) "This workout is already paused." else "Resume is only available while the workout is paused."
        }
        val occurredAt = workoutEventInstant(ServerClock.now(), snapshot.session)
        val id = UUID.randomUUID().toString()
        val request = JsonObject().apply {
            addProperty("revision", snapshot.session.revision)
            addProperty("mutationId", id)
            addProperty("occurredAt", occurredAt.toString())
        }
        val nowEpochMs = System.currentTimeMillis()
        val pausedRest = if (pause) snapshot.restEndsAtEpochMs?.let { RestTimerPolicy.remainingMs(it, nowEpochMs) }?.takeIf { it > 0L } else null
        val resumedDeadline = if (pause) null else RestTimerPolicy.resumeDeadline(snapshot.pausedRestRemainingMs, nowEpochMs)
        val nextSession = if (pause) snapshot.session.copy(pausedAt = occurredAt.toString()) else snapshot.session.copy(
            pausedAt = null,
            pausedSeconds = snapshot.session.pausedSeconds + pausedSecondsBetween(snapshot.session.pausedAt, occurredAt.toString())
        )
        val next = snapshot.copy(
            session = nextSession,
            setTimers = snapshot.setTimers.orEmpty().mapValues { (_, timer) -> if (pause) timer.pause(nowEpochMs) else timer.resume(nowEpochMs) },
            restEndsAtEpochMs = resumedDeadline,
            pausedRestRemainingMs = if (pause) pausedRest else null,
            restGeneration = if (resumedDeadline != null) UUID.randomUUID().toString() else null
        )
        store.enqueueIfCurrent(snapshot, next, PendingOperation(0, id, if (pause) "pause" else "resume", snapshot.session.id,
            revision = snapshot.session.revision, requestJson = request.toString(), baselineJson = gson.toJson(snapshot.session),
            createdAt = occurredAt.toString(), attempted = false))
        if (pause) WorkoutOngoingService.update(application, snapshot.session.name)
        else if (resumedDeadline != null) WorkoutOngoingService.startRest(application, snapshot.session.name)
        else WorkoutOngoingService.start(application, snapshot.session.name)
        dispatcher.sendNow()
    }

    private fun queueSetPatch(snapshot: WorkoutSnapshot, exercise: WorkoutExercise, set: WorkoutSet, patch: SetPatch) {
        val updated = snapshot.session.exercises.map { current ->
            if (current.id != exercise.id) current else current.copy(sets = current.sets.map { if (it.id == set.id) it.copy(
                weightKg = patch.weightKg, reps = patch.reps, durationSeconds = patch.durationSeconds, rpe = patch.rpe, rir = patch.rir, done = patch.done
            ) else it })
        }
        val nextSession = snapshot.session.copy(exercises = updated)
        val id = UUID.randomUUID().toString()
        // Only the values a lifter logs are sent; the warm-up flag and resistance mode belong to the phone.
        val request = JsonObject().apply {
            addProperty("revision", snapshot.session.revision)
            addProperty("mutationId", id)
            add("weightKg", gson.toJsonTree(patch.weightKg))
            add("reps", gson.toJsonTree(patch.reps))
            add("durationSeconds", gson.toJsonTree(patch.durationSeconds))
            add("rpe", gson.toJsonTree(patch.rpe))
            add("rir", gson.toJsonTree(patch.rir))
            addProperty("done", patch.done)
        }
        val shouldRest = patch.done && RestPolicy.shouldRestAfter(nextSession, exercise.id, set.id)
        val restSeconds = RestPolicy.restSecondsAfter(exercise, set, snapshot.defaultRestSeconds)
        val restGeneration = if (shouldRest && restSeconds > 0) UUID.randomUUID().toString() else null
        val restDeadline = if (restGeneration != null) System.currentTimeMillis() + restSeconds * 1_000L else null
        val restDurationMs = if (restGeneration != null) restSeconds * 1_000L else null
        val restOccurredAt = workoutEventInstant(ServerClock.now(), snapshot.session).toString()
        val restRunning = snapshot.restEndsAtEpochMs != null || snapshot.pausedRestRemainingMs != null
        // Undo takes back this watch's own rest only; a rest the phone has since started for a later set keeps running.
        val keepRest = RestPolicy.undoKeepsRest(patch.done, snapshot.session.rest, secureStore.deviceId())
        val updatedSessionRest = when {
            shouldRest && restGeneration != null && restDeadline != null -> {
                val restObj = JsonObject().apply {
                    addProperty("action", "start")
                    addProperty("seconds", restSeconds)
                    addProperty("generation", restGeneration)
                    addProperty("originDeviceId", secureStore.deviceId())
                    addProperty("occurredAt", restOccurredAt)
                }
                request.add("rest", restObj)
                SessionRest(
                    generation = restGeneration,
                    status = "running",
                    deadlineUtc = Instant.ofEpochMilli(ServerClock.toServer(restDeadline)).toString(),
                    pausedRemainingMs = 0,
                    durationMs = restDurationMs,
                    originDeviceId = secureStore.deviceId()
                )
            }
            !shouldRest && restRunning && !keepRest -> {
                val restObj = JsonObject().apply {
                    addProperty("action", "skip")
                    addProperty("generation", UUID.randomUUID().toString())
                    addProperty("originDeviceId", secureStore.deviceId())
                    addProperty("occurredAt", restOccurredAt)
                    SyncMergePolicy.addExpectedGeneration(this, snapshot.restGeneration ?: snapshot.session.rest?.generation)
                }
                request.add("rest", restObj)
                SessionRest(generation = null, status = "idle")
            }
            else -> nextSession.rest
        }
        val nextActiveId = if (patch.done) RestPolicy.nextExerciseId(nextSession, exercise.id, set.id) else exercise.id
        val focusAt = FocusPolicy.nowStamp()
        val nextSnapshot = snapshot.copy(
            session = nextSession.copy(rest = updatedSessionRest),
            activeExerciseId = nextActiveId,
            activeExerciseUpdatedAt = focusAt,
            restEndsAtEpochMs = if (keepRest) snapshot.restEndsAtEpochMs else restDeadline,
            restDurationMs = if (keepRest) snapshot.restDurationMs else restDurationMs,
            restGeneration = if (keepRest) snapshot.restGeneration else restGeneration,
            pausedRestRemainingMs = if (keepRest) snapshot.pausedRestRemainingMs else null,
            alertedRestGeneration = if (keepRest) snapshot.alertedRestGeneration else null,
            lastLoggedSetId = if (patch.done) set.id else null,
            setTimers = if (patch.done) snapshot.setTimers.orEmpty() - set.id else snapshot.setTimers
        )
        store.enqueueIfCurrent(snapshot, nextSnapshot, PendingOperation(0, id, "set", snapshot.session.id, set.id, snapshot.session.revision,
            request.toString(), gson.toJson(snapshot.session), Instant.now().toString(), false))
        if (restDeadline != null) WorkoutOngoingService.startRest(application, snapshot.session.name)
        else WorkoutOngoingService.update(application, snapshot.session.name)
        dispatcher.sendNow()
        if (nextActiveId != null) pushFocusAsync(snapshot.session.id, nextActiveId, focusAt)
    }

    /** Queues an unlogged draft edit (done = false) without touching rest timers, active exercise, or undo history. */
    private fun queueDraftSetPatch(snapshot: WorkoutSnapshot, exercise: WorkoutExercise, set: WorkoutSet, patch: SetPatch) {
        val updated = snapshot.session.exercises.map { current ->
            if (current.id != exercise.id) current else current.copy(sets = current.sets.map { if (it.id == set.id) it.copy(
                weightKg = patch.weightKg, reps = patch.reps, durationSeconds = patch.durationSeconds, rpe = patch.rpe, rir = patch.rir, done = false
            ) else it })
        }
        val nextSession = snapshot.session.copy(exercises = updated)
        val id = UUID.randomUUID().toString()
        val request = JsonObject().apply {
            addProperty("revision", snapshot.session.revision)
            addProperty("mutationId", id)
            add("weightKg", gson.toJsonTree(patch.weightKg))
            add("reps", gson.toJsonTree(patch.reps))
            add("durationSeconds", gson.toJsonTree(patch.durationSeconds))
            add("rpe", gson.toJsonTree(patch.rpe))
            add("rir", gson.toJsonTree(patch.rir))
            addProperty("done", false)
        }
        // The set holds its time now. A stopped timer kept beside it would bring its older reading back the next
        // time the page is made.
        val timers = snapshot.setTimers.orEmpty().filterNot { (id, timer) -> id == set.id && timer.startedAt == null }
        val nextSnapshot = snapshot.copy(session = nextSession, setTimers = timers)
        store.enqueueOrReplaceDraftIfCurrent(snapshot, nextSnapshot, PendingOperation(0, id, "set", snapshot.session.id, set.id,
            snapshot.session.revision, request.toString(), gson.toJson(snapshot.session), Instant.now().toString(), false))
        dispatcher.sendNow()
    }

    /**
     * A local action reads the snapshot, builds its replacement and writes it; a sync acknowledgement
     * on another thread can land in between. The store refuses that stale write and the action is
     * rebuilt from the newer snapshot, so a logged set never restores an older server revision.
     */
    private fun <T> retryOnRace(action: () -> T): T {
        repeat(MAX_RACE_RETRIES - 1) {
            try { return action() } catch (_: SnapshotChangedException) { /* rebuild from the newer snapshot */ }
        }
        return action()
    }

    private fun requireSnapshot(): WorkoutSnapshot = store.readSnapshot() ?: error("Open an active WorkoutApp session on your watch first.")

    companion object {
        const val LB_PER_KG = 2.2046226218
        /** Mirrors the API: one timed set lasts at most two hours. */
        const val MAX_SET_SECONDS = 7_200
        private const val MAX_RACE_RETRIES = 5

        @Volatile private var shared: WorkoutRepository? = null

        fun get(context: Context): WorkoutRepository = shared ?: synchronized(this) {
            shared ?: WorkoutRepository(context.applicationContext).also { shared = it }
        }

        fun hasLoggedWorkingSet(session: WorkoutSession): Boolean =
            session.exercises.any { exercise -> exercise.sets.any { it.done && !it.warmup } }

        private fun firstIncomplete(session: WorkoutSession): String? =
            session.exercises.firstOrNull { exercise -> exercise.sets.any { !it.done } }?.id
    }
}
