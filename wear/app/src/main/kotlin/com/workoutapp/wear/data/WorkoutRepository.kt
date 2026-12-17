package com.workoutapp.wear.data

import android.content.Context
import android.os.SystemClock
import com.google.gson.Gson
import com.google.gson.JsonObject
import com.workoutapp.wear.service.WorkoutOngoingService
import com.workoutapp.wear.ui.carriedLoadKg
import com.workoutapp.wear.ui.liveAim
import com.workoutapp.wear.ui.resolveLoadEntry
import com.workoutapp.wear.ui.startingLoadKg
import java.time.Instant
import java.util.UUID
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * The watch's single entry point to the live workout. Logging is local-first: every edit is written
 * to the store with its projected result before any request, then replayed in order. The watch only
 * joins a workout already running in WorkoutApp; starting, editing exercises and discarding stay on
 * the phone.
 */
class WorkoutRepository private constructor(context: Context) {
    private val application = context.applicationContext
    val store = WorkoutStore.get(application)
    val secureStore = SecureTokenStore(application)
    private val api = WorkoutApi(com.workoutapp.wear.BuildConfig.API_BASE_URL, secureStore)
    private val sync = WorkoutSyncCoordinator(application, store, api)
    private val dispatcher = SyncDispatcher(application) { syncPending() }
    private val gson: Gson = WearGson
    @Volatile private var readAtMs = 0L
    private val changes = ChangeWaiter(store, api) { session -> showChanged(session) }

    // Replay, refresh and conflict resolution read the queue head, wait on the network and write
    // back; one gate for the process stops the activity and the sync worker interleaving them.
    private val gate = Mutex()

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
    suspend fun awaitChange(maxMs: Long): Boolean = changes.await(maxMs).also { readAtMs = SystemClock.elapsedRealtime() }

    /** True while the screen is already waiting on WorkoutApp, so the background service need not. */
    val isAwaitingChange: Boolean get() = changes.isWaiting

    suspend fun refresh(): WorkoutSnapshot? = gate.withLock {
        if (!isPaired()) return@withLock store.readSnapshot()
        if (store.pendingOperations().isNotEmpty()) {
            val outcome = syncLocked()
            val local = store.readSnapshot()
            if (outcome.sessionExpired || !isPaired() || local?.conflictOperationId != null ||
                (local?.pendingFinish == true && store.pendingOperations().isNotEmpty())) {
                return@withLock local
            }
            if (outcome.pending && outcome.message == WorkoutSyncCoordinator.OFFLINE_MESSAGE) {
                throw java.io.IOException("offline")
            }
        }
        val active = try {
            api.active()
        } catch (failure: ApiFailure) {
            if (failure.statusCode == 401) secureStore.clearDeviceSession()
            throw failure
        }
        readAtMs = SystemClock.elapsedRealtime()
        // An unchanged answer is taken in too: the screen may have lost the workout since (a disconnect, then
        // pairing again), and a rest is placed on this watch's clock afresh as its measurement improves.
        adopt(active)
    }

    /** Shows a workout another device just changed. The account's own settings are read by the next [refresh]. */
    private suspend fun showChanged(session: WorkoutSession) = gate.withLock {
        val local = store.readSnapshot() ?: return@withLock
        if (local.session.id != session.id || session.revision <= local.session.revision || local.conflictOperationId != null) return@withLock
        adopt(ActiveWorkoutResponse(unit = local.unit, restSeconds = local.defaultRestSeconds, trackRir = local.trackRir, session = session))
    }

    /** Takes the server's live workout while keeping queued edits and watch-only state (rest, current exercise). */
    private fun adopt(active: ActiveWorkoutResponse): WorkoutSnapshot? {
        val remote = active.session
        val before = store.readSnapshot()
        val next = store.update { local, pending ->
            val ownEdits = local != null && (pending.any { it.sessionId == local.session.id } || local.conflictOperationId != null)
            when {
                // Edits that could not be sent stay visible until a later sync settles them.
                ownEdits && remote?.id != local?.session?.id -> local
                remote == null -> null
                local?.session?.id == remote.id -> {
                    val nowMs = System.currentTimeMillis()
                    val rest = RestSync.forAdoption(local, remote, pending, nowMs)
                    val projected = SessionProjection.project(remote, pending)
                    val timers = reconcileAdoptedTimers(local, projected, nowMs)
                    val lastLogged = local.lastLoggedSetId?.takeIf { id ->
                        projected.exercises.any { e -> e.sets.any { it.id == id && it.done } }
                    }

                    local.copy(
                        session = projected,
                        unit = active.unit,
                        defaultRestSeconds = active.restSeconds,
                        trackRir = active.trackRir != false,
                        activeExerciseId = RestPolicy.followedExerciseId(local.session, projected)
                            ?: local.activeExerciseId?.takeIf { id -> remote.exercises.any { it.id == id } }
                            ?: firstIncomplete(remote),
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

                    WorkoutSnapshot(
                        session = remote,
                        unit = active.unit,
                        defaultRestSeconds = active.restSeconds,
                        trackRir = active.trackRir != false,
                        activeExerciseId = firstIncomplete(remote),
                        restEndsAtEpochMs = rest.deadlineMs,
                        restGeneration = rest.generation,
                        pausedRestRemainingMs = rest.pausedRemainingMs,
                        restDurationMs = rest.durationMs
                    )
                }
            }
        }
        if (next == null) WorkoutOngoingService.stop(application)
        // Read every couple of seconds: an answer that changes nothing leaves the notification and alerts alone.
        else if (next == before && WorkoutOngoingService.isRunning) return next
        else if (next.session.active || next.pendingFinish) {
            if (next.restEndsAtEpochMs != null) WorkoutOngoingService.startRest(application, next.session.name)
            else WorkoutOngoingService.start(application, next.session.name)
        }
        return next
    }

    fun resumeBackgroundTracking() {
        val snapshot = store.readSnapshot() ?: return
        if (!snapshot.session.active && !snapshot.pendingFinish) return
        WorkoutOngoingService.start(application, snapshot.session.name)
    }

    suspend fun beginPairing(): PairingStart {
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
        if (displayWeight != null && displayWeight < 0) return
        val setIndex = exercise.sets.indexOfFirst { it.id == set.id }
        val isWarmup = set.warmup || (setIndex >= 0 && exercise.prescription.getOrNull(setIndex)?.warmup == true)
        val timed = exercise.trackingMode == "duration"
        val weightKg = resolveCanonicalWeightKg(snapshot, exercise, set, setIndex, isWarmup, displayWeight)
        val nextReps = if (timed) null else reps?.takeIf { it in 1..1000 } ?: set.reps
        val nextDuration = if (timed) durationSeconds?.takeIf { it in 1..MAX_SET_SECONDS } else null
        val actualRir = if (timed) null else RirPolicy.normalize(rir, isWarmup)
        val nextRpe = if (timed) null else RirPolicy.toRpe(actualRir)
        val sameWeight = if (weightKg == null || set.weightKg == null) weightKg == set.weightKg else kotlin.math.abs(weightKg - set.weightKg) < 1e-6
        if (sameWeight && nextReps == set.reps && nextDuration == set.durationSeconds && nextRpe == set.rpe && actualRir == set.rir) return
        queueDraftSetPatch(snapshot, exercise, set, SetPatch(weightKg, nextReps, nextDuration, nextRpe, actualRir, false))
    }

    private fun logSetOnce(exerciseId: String, setId: String, reps: Int?, displayWeight: Double?, rir: String?, durationSeconds: Int?) {
        if (durationSeconds == null) require(reps != null && reps in 1..1000) { "Enter between 1 and 1000 reps." }
        else require(durationSeconds in 1..MAX_SET_SECONDS) { "Enter a time between 1 second and 2 hours." }
        require(displayWeight == null || displayWeight >= 0) { "Load cannot be negative." }
        val snapshot = requireSnapshot()
        check(snapshot.session.active && snapshot.session.pausedAt == null && !snapshot.pendingFinish) { "Resume the workout before logging a set." }
        val exercise = snapshot.session.exercises.firstOrNull { it.id == exerciseId } ?: error("This exercise is no longer in the workout.")
        val set = exercise.sets.firstOrNull { it.id == setId } ?: error("This set is no longer in the workout.")
        val setIndex = exercise.sets.indexOfFirst { it.id == set.id }
        val isWarmup = set.warmup || (setIndex >= 0 && exercise.prescription.getOrNull(setIndex)?.warmup == true)
        val weightKg = resolveCanonicalWeightKg(snapshot, exercise, set, setIndex, isWarmup, displayWeight)
        val actualRir = RirPolicy.normalize(rir, isWarmup)
        val timed = durationSeconds != null
        val patch = SetPatch(weightKg, if (timed) null else reps, durationSeconds, RirPolicy.toRpe(actualRir), actualRir, true)
        queueSetPatch(snapshot, exercise, set, patch)
    }

    /** Preserves canonical kg when the UI submits an untouched or gym-listed display load. */
    private fun resolveCanonicalWeightKg(
        snapshot: WorkoutSnapshot,
        exercise: WorkoutExercise,
        set: WorkoutSet,
        setIndex: Int,
        isWarmup: Boolean,
        displayWeight: Double?
    ): Double? {
        val loadEditable = resolveLoadEntry(exercise, set, isWarmup) in EDITABLE_LOAD_MODES
        val carriedKg = if (setIndex >= 0 && !isWarmup && loadEditable) carriedLoadKg(exercise, setIndex) else null
        val aim = if (setIndex >= 0 && !isWarmup) liveAim(snapshot, exercise)[setIndex] else null
        val baselineKg = startingLoadKg(set, aim, carriedKg)
        val baselineDisplay = baselineKg?.let { if (snapshot.unit == "lb") it * LB_PER_KG else it }
        val listedKg = displayWeight?.let { entered -> exercise.availableLoadsKg?.firstOrNull { load ->
            kotlin.math.abs((if (snapshot.unit == "lb") load * LB_PER_KG else load) - entered) < 0.005
        } }
        return if (displayWeight != null && baselineDisplay != null && kotlin.math.abs(displayWeight - baselineDisplay) < 1e-9)
            baselineKg else listedKg ?: displayWeight?.let { if (snapshot.unit == "lb") it / LB_PER_KG else it }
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
        if (!snapshot.session.active || snapshot.session.pausedAt != null || snapshot.pendingFinish || seconds <= 0) return snapshot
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
        val baseDeadline = snapshot.restEndsAtEpochMs?.coerceAtLeast(now) ?: now
        val extensionMs = seconds * 1_000L
        val nextDeadline = baseDeadline + extensionMs
        val priorDuration = snapshot.restDurationMs?.takeIf { snapshot.restEndsAtEpochMs != null && snapshot.restEndsAtEpochMs > now }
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
        store.update { snapshot, _ -> snapshot?.copy(activeExerciseId = exerciseId) }
    }

    fun clearNotice() = store.clearNotice()

    /** True once per install, so opening a workout asks for notifications without nagging. */
    fun claimNotificationPrompt(): Boolean = store.claimNotificationPrompt()

    suspend fun syncPending(): SyncOutcome = gate.withLock {
        syncLocked().also { outcome -> if (outcome.retryable) dispatcher.ensureRetry() }
    }

    private suspend fun syncLocked(): SyncOutcome {
        if (store.pendingOperations().isNotEmpty() && !isPaired()) {
            return SyncOutcome(pending = true, needsPairing = true, message = "Pair this watch again to sync saved changes.")
        }
        val outcome = sync.syncPending()
        if (outcome.sessionExpired) secureStore.clearDeviceSession()
        if (!outcome.pending) dispatcher.markSettled()
        return outcome
    }

    suspend fun resolveConflict(keepWatchValue: Boolean) {
        gate.withLock {
            sync.resolveConflict(keepWatchValue)
            val outcome = syncLocked()
            if (outcome.retryable) dispatcher.ensureRetry()
        }
    }

    /** Behind the gate, so a refresh already on the wire cannot bring the workout back after it is cleared. */
    suspend fun disconnect() = gate.withLock {
        check(store.pendingOperations().isEmpty()) { "Sync or review pending workout changes before disconnecting this watch." }
        // The watch stays paired until WorkoutApp has revoked its session, so a lost or offline watch
        // never leaves a live session behind; offline, the lifter is told why rather than shown a socket error.
        try {
            api.revoke()
        } catch (failure: ApiFailure) {
            if (failure.statusCode != 401) throw failure
        } catch (offline: java.io.IOException) {
            throw IllegalStateException("Connect this watch to the internet to disconnect it from WorkoutApp.", offline)
        }
        secureStore.clearDeviceSession()
        secureStore.clearPendingPairing()
        store.clearAll()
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
            pausedSeconds = snapshot.session.pausedSeconds + (snapshot.session.pausedAt?.let {
                runCatching { ((occurredAt.toEpochMilli() - Instant.parse(it).toEpochMilli()).coerceAtLeast(0) / 1_000L) }.getOrNull()
            } ?: 0L)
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
            !shouldRest && (snapshot.restEndsAtEpochMs != null || snapshot.pausedRestRemainingMs != null) -> {
                val restObj = JsonObject().apply {
                    addProperty("action", "skip")
                    addProperty("generation", UUID.randomUUID().toString())
                    addProperty("originDeviceId", secureStore.deviceId())
                    addProperty("occurredAt", restOccurredAt)
                }
                request.add("rest", restObj)
                SessionRest(generation = null, status = "idle")
            }
            else -> nextSession.rest
        }
        val nextSnapshot = snapshot.copy(
            session = nextSession.copy(rest = updatedSessionRest),
            activeExerciseId = if (patch.done) RestPolicy.nextExerciseId(nextSession, exercise.id, set.id) else exercise.id,
            restEndsAtEpochMs = restDeadline,
            restDurationMs = restDurationMs,
            restGeneration = restGeneration,
            pausedRestRemainingMs = null,
            alertedRestGeneration = null,
            lastLoggedSetId = if (patch.done) set.id else null,
            setTimers = if (patch.done) snapshot.setTimers.orEmpty() - set.id else snapshot.setTimers
        )
        store.enqueueIfCurrent(snapshot, nextSnapshot, PendingOperation(0, id, "set", snapshot.session.id, set.id, snapshot.session.revision,
            request.toString(), gson.toJson(snapshot.session), Instant.now().toString(), false))
        if (restDeadline != null) WorkoutOngoingService.startRest(application, snapshot.session.name)
        else WorkoutOngoingService.update(application, snapshot.session.name)
        dispatcher.sendNow()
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
        val nextSnapshot = snapshot.copy(session = nextSession)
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
        private val EDITABLE_LOAD_MODES = setOf("external", "added", "assistance")
        private const val MAX_RACE_RETRIES = 5

        @Volatile private var shared: WorkoutRepository? = null

        fun get(context: Context): WorkoutRepository = shared ?: synchronized(this) {
            shared ?: WorkoutRepository(context.applicationContext).also { shared = it }
        }

        fun hasLoggedWorkingSet(session: WorkoutSession): Boolean =
            session.exercises.any { exercise -> exercise.sets.any { it.done && !it.warmup } }

        /**
         * Keeps watch-local timed-set stopwatches aligned with phone changes: drops timers for sets
         * already logged or removed on the phone, and freezes/resumes running timers when the phone
         * pauses or resumes the workout.
         */
        internal fun reconcileAdoptedTimers(
            local: WorkoutSnapshot,
            projected: WorkoutSession,
            nowMs: Long
        ): Map<String, SetTimerSnapshot> {
            val timers = local.setTimers.orEmpty()
            if (timers.isEmpty()) return emptyMap()
            val openSetIds = projected.exercises.asSequence()
                .flatMap { it.sets.asSequence() }
                .filter { !it.done }
                .map { it.id }
                .toSet()
            val becamePaused = local.session.pausedAt == null && projected.pausedAt != null
            val becameResumed = local.session.pausedAt != null && projected.pausedAt == null
            val pauseAtMs = if (becamePaused) {
                ServerClock.watchMs(projected.pausedAt) ?: nowMs
            } else nowMs
            return timers.filterKeys { it in openSetIds }.mapValues { (_, timer) ->
                when {
                    becamePaused -> timer.pause(pauseAtMs)
                    becameResumed -> timer.resume(nowMs)
                    else -> timer
                }
            }
        }

        private fun firstIncomplete(session: WorkoutSession): String? =
            session.exercises.firstOrNull { exercise -> exercise.sets.any { !it.done } }?.id
    }
}
