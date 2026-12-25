package com.workoutapp.wear.data

import android.content.Context
import com.google.gson.JsonObject
import com.workoutapp.wear.service.WorkoutOngoingService
import java.time.Instant
import java.util.UUID
import kotlin.coroutines.cancellation.CancellationException

/**
 * Replays the watch's queued edits in order. Callers must serialize calls (the repository holds one
 * process-wide gate), because a replay reads the queue head, sends it, then acknowledges it.
 *
 * Failures are classified so the queue never wedges: revision races are rebased, a workout closed
 * on the phone releases its edits, edits WorkoutApp refuses are dropped with a notice, and only
 * transient failures (network, 408, 429, 5xx) are left for a retry.
 */
class WorkoutSyncCoordinator(
    private val context: Context,
    private val store: WorkoutStore,
    private val api: WorkoutGateway
) {
    private val gson = WearGson

    suspend fun syncPending(): SyncOutcome {
        // Counted per queue head: every queued edit carries the revision it was made on, so each one
        // after the first is expected to rebase once; only one edit rebasing repeatedly is a loop.
        var rebases = 0
        var head: Long? = null
        while (true) {
            val snapshot = store.readSnapshot()
            if (snapshot?.conflictOperationId != null && store.pendingOperations().isNotEmpty()) return SyncOutcome(conflict = true, pending = true)
            val operation = store.takeNextOperation() ?: return SyncOutcome()
            if (operation.sequence != head) {
                head = operation.sequence
                rebases = 0
            }
            val server = try {
                api.send(operation)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: ApiFailure) {
                when (val next = recover(operation, failure, rebases)) {
                    Step.Retry -> { rebases++; continue }
                    Step.Next -> continue
                    is Step.Stop -> return next.outcome
                }
            } catch (failure: Exception) {
                return SyncOutcome(pending = true, message = OFFLINE_MESSAGE)
            }
            if (operation.type == "finish") {
                if (server.prCount > 0) {
                    val records = if (server.prCount == 1) "personal best" else "personal bests"
                    store.postNotice("Workout saved. ${server.prCount} $records!")
                } else {
                    store.postNotice("Workout saved.")
                }
                store.clearAll()
                WorkoutOngoingService.stop(context)
                try { api.flushPendingIntegration() }
                catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { /* Saved workout and durable server queue remain authoritative. */ }
                return SyncOutcome(finished = true)
            }
            var adoptedRest: RestSyncState? = null
            var queueDrained = false
            var remainingAfterAck: List<PendingOperation> = emptyList()
            store.acknowledge(operation.sequence) { current, remaining ->
                remainingAfterAck = remaining
                // Pause, resume and rest mutations finalize their rest generation and clamped deadline
                // server-side; adopt them once the queue drains so later +30/-30/Skip send the server's
                // generation and never double-buzz or keep a cleared rest alive.
                val rest = if (operation.type in REST_AUTHORITATIVE_OPERATIONS) {
                    RestSync.forAdoption(current, server, remaining, System.currentTimeMillis())
                } else null
                adoptedRest = rest
                queueDrained = remaining.none { it.sessionId == server.id }
                current.copy(
                    session = SessionProjection.project(server, remaining),
                    pendingFinish = remaining.any { it.type == "finish" },
                    restEndsAtEpochMs = if (rest != null) rest.deadlineMs else current.restEndsAtEpochMs,
                    restGeneration = if (rest != null) rest.generation else current.restGeneration,
                    pausedRestRemainingMs = if (rest != null) rest.pausedRemainingMs else current.pausedRestRemainingMs,
                    restDurationMs = if (rest != null) rest.durationMs else current.restDurationMs
                )
            }
            if (operation.type == "resume") {
                val nextRestOp = remainingAfterAck.firstOrNull { it.sessionId == server.id }
                if (nextRestOp?.type == "rest") {
                    val request = runCatching { gson.fromJson(nextRestOp.requestJson, JsonObject::class.java) }.getOrNull()
                    if (request != null) {
                        val mutationId = UUID.randomUUID().toString()
                        request.addProperty("revision", server.revision)
                        request.addProperty("mutationId", mutationId)
                        SyncMergePolicy.addExpectedGeneration(request, server.rest?.generation)
                        store.rewriteOperation(nextRestOp.sequence, mutationId, server.revision, request.toString(), gson.toJson(server))
                    }
                }
            }
            if (adoptedRest != null && queueDrained) {
                if (adoptedRest?.deadlineMs != null) WorkoutOngoingService.startRest(context, server.name)
                else WorkoutOngoingService.update(context, server.name)
            }
        }
    }

    suspend fun resolveConflict(keepWatchValue: Boolean) {
        val snapshot = store.readSnapshot() ?: return
        val operationId = snapshot.conflictOperationId ?: return
        val remote = snapshot.conflictSession ?: return
        val operation = store.pendingOperations().firstOrNull { it.id == operationId } ?: run {
            store.update { current, _ -> current?.copy(conflictOperationId = null, conflictSession = null) }
            return
        }

        val alreadySatisfied = keepWatchValue && (
            (operation.type == "pause" && remote.pausedAt != null) ||
                (operation.type == "resume" && remote.pausedAt == null)
        )
        val adoptRemoteRest = !keepWatchValue || alreadySatisfied
        if (keepWatchValue && !alreadySatisfied) {
            val id = UUID.randomUUID().toString()
            val request = gson.fromJson(operation.requestJson, JsonObject::class.java)
            request.addProperty("revision", remote.revision)
            request.addProperty("mutationId", id)
            val eventInstant = workoutEventInstant(ServerClock.now(), remote).toString()
            if (operation.type == "pause" || operation.type == "resume") request.addProperty("occurredAt", eventInstant)
            // Keep the watch's finish timestamp when it still follows remote timing; otherwise
            // advance it so keeping the watch's finish does not hit a second 409.
            if (operation.type == "finish") {
                val existing = runCatching { Instant.parse(request.get("finishedAt")?.asString) }.getOrNull()
                val nextFinishedAt = if (remote.revision == operation.revision || remote.pausedAt != null || existing == null) {
                    eventInstant
                } else {
                    workoutEventInstant(existing, remote).toString()
                }
                request.addProperty("finishedAt", nextFinishedAt)
            }
            if (operation.type == "rest") SyncMergePolicy.addExpectedGeneration(request, remote.rest?.generation)
            store.rewriteOperation(operation.sequence, id, remote.revision, request.toString(), gson.toJson(remote))
        } else {
            store.removeOperation(operation.sequence)
        }
        var updatedRest: RestSyncState? = null
        val updated = store.update { current, remaining ->
            if (current == null) return@update null
            val rest = if (adoptRemoteRest) RestSync.forAdoption(current, remote, remaining, System.currentTimeMillis()) else null
            updatedRest = rest
            current.copy(
                session = SessionProjection.project(remote, remaining),
                pendingFinish = remaining.any { it.type == "finish" },
                conflictOperationId = null,
                conflictSession = null,
                restEndsAtEpochMs = if (rest != null) rest.deadlineMs else current.restEndsAtEpochMs,
                restGeneration = if (rest != null) rest.generation else current.restGeneration,
                pausedRestRemainingMs = if (rest != null) rest.pausedRemainingMs else current.pausedRestRemainingMs,
                restDurationMs = if (rest != null) rest.durationMs else current.restDurationMs
            )
        }
        if (updated != null && updatedRest != null) {
            if (updatedRest?.deadlineMs != null) WorkoutOngoingService.startRest(context, updated.session.name)
            else WorkoutOngoingService.update(context, updated.session.name)
        }
    }

    private sealed interface Step {
        data object Retry : Step
        data object Next : Step
        data class Stop(val outcome: SyncOutcome) : Step
    }

    private suspend fun recover(operation: PendingOperation, failure: ApiFailure, rebases: Int): Step = when (failure.statusCode) {
        401 -> Step.Stop(SyncOutcome(pending = true, sessionExpired = true, message = failure.message))
        404, 409 -> reconcile(operation, failure, rebases)
        400, 403, 422 -> {
            reject(operation, failure.message ?: "WorkoutApp could not accept a change from the watch.")
            Step.Next
        }
        else -> Step.Stop(SyncOutcome(pending = true, message = failure.message ?: OFFLINE_MESSAGE))
    }

    /** Reads the live workout to learn why an edit was refused, then rebases, reviews, or releases it. */
    private suspend fun reconcile(operation: PendingOperation, failure: ApiFailure, rebases: Int): Step {
        val remote = try {
            api.workout(operation.sessionId)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (lookup: ApiFailure) {
            return when (lookup.statusCode) {
                404 -> { closeSession(operation.sessionId); Step.Next }
                401 -> Step.Stop(SyncOutcome(pending = true, sessionExpired = true, message = lookup.message))
                else -> Step.Stop(SyncOutcome(pending = true, message = failure.message))
            }
        } catch (lookup: Exception) {
            return Step.Stop(SyncOutcome(pending = true, message = OFFLINE_MESSAGE))
        }

        if (!remote.active) {
            closeSession(operation.sessionId)
            return Step.Next
        }
        // Values typed for a set nobody logged are worth sending, never a review or a warning.
        fun dropDraft(): Step {
            store.removeOperation(operation.sequence)
            adoptAfterRemoval(operation, remote)
            return Step.Next
        }
        val draft = SyncMergePolicy.isDraft(operation)
        if (operation.type == "set" && remote.exercises.none { exercise -> exercise.sets.any { it.id == operation.setId } }) {
            if (draft) return dropDraft()
            reject(operation, "A set logged on the watch was removed in WorkoutApp, so it was not saved.", remote)
            return Step.Next
        }
        // The same revision means the refusal was not a race another device won; resending the same
        // request would be refused again, so the lifter decides instead of the loop.
        if (remote.revision == operation.revision || rebases >= MAX_REBASES_PER_SYNC) {
            if (draft) return dropDraft()
            store.setConflict(operation.id, remote)
            return Step.Stop(SyncOutcome(conflict = true, pending = true, message = failure.message))
        }
        if (SyncMergePolicy.alreadySettled(operation, remote)) {
            store.removeOperation(operation.sequence)
            adoptAfterRemoval(operation, remote)
            return Step.Next
        }
        if (SyncMergePolicy.exerciseSwapped(operation, remote)) {
            if (draft) return dropDraft()
            reject(operation, "WorkoutApp swapped this exercise, so the set from the watch was not saved.", remote)
            return Step.Next
        }
        val rebased = when (operation.type) {
            "set" -> SyncMergePolicy.rebaseSet(operation, remote)
            "pause", "resume" -> SyncMergePolicy.rebaseTiming(operation, remote)
            "finish" -> SyncMergePolicy.rebaseFinish(operation, remote)
            "rest" -> SyncMergePolicy.rebaseRest(operation, remote)
            else -> null
        }
        if (rebased == null) {
            if (draft) return dropDraft()
            store.setConflict(operation.id, remote)
            val message = when (operation.type) {
                "set" -> "WorkoutApp changed this same set. Review both values before syncing."
                "finish" -> "WorkoutApp changed the workout before the watch finished it. Review both versions before syncing."
                "rest" -> "WorkoutApp changed the workout rest. Review both versions before syncing."
                else -> "WorkoutApp changed the workout timing. Review both versions before syncing."
            }
            return Step.Stop(SyncOutcome(conflict = true, pending = true, message = message))
        }
        val mutationId = UUID.randomUUID().toString()
        rebased.addProperty("revision", remote.revision)
        rebased.addProperty("mutationId", mutationId)
        store.rewriteOperation(operation.sequence, mutationId, remote.revision, rebased.toString(), gson.toJson(remote))
        store.update { current, remaining -> current?.copy(session = SessionProjection.project(remote, remaining)) }
        return Step.Retry
    }

    /** Drops one edit WorkoutApp will never accept and re-reads the workout so the screen matches it. */
    private suspend fun reject(operation: PendingOperation, reason: String, knownRemote: WorkoutSession? = null) {
        // The explanation is written first: a crash between the two leaves a notice and a retry that is
        // refused again, never a silently dropped edit. It names the values so they can be re-entered.
        val values = LostEditSummary.describe(operation, store.readSnapshot()?.unit ?: "kg")
        if (!SyncMergePolicy.isDraft(operation)) store.postNotice(if (values == null) reason else "$reason Not saved: $values.")
        store.removeOperation(operation.sequence)
        // Clear pendingFinish immediately so a failed follow-up GET never strands FinishPendingScreen.
        val afterRemove = store.update { current, remaining ->
            if (current?.session?.id != operation.sessionId) current
            else current.copy(
                pendingFinish = remaining.any { it.type == "finish" },
                lastLoggedSetId = current.lastLoggedSetId?.takeUnless { it == operation.setId }
            )
        }
        val remote = knownRemote ?: try {
            api.workout(operation.sessionId)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (lookup: ApiFailure) {
            if (lookup.statusCode == 404) closeSession(operation.sessionId)
            null
        } catch (lookup: Exception) {
            null
        }
        if (remote == null) {
            if (afterRemove != null && operation.type == "finish") {
                WorkoutOngoingService.update(context, afterRemove.session.name)
            }
            return
        }
        adoptAfterRemoval(operation, remote, forgetLoggedSet = true)
    }

    /** Shows WorkoutApp's copy once an edit has left the queue without being sent. */
    private fun adoptAfterRemoval(operation: PendingOperation, remote: WorkoutSession, forgetLoggedSet: Boolean = false) {
        var adoptedRest: RestSyncState? = null
        val updated = store.update { current, remaining ->
            if (current?.session?.id != remote.id) current
            else {
                val rest = RestSync.forAdoption(current, remote, remaining, System.currentTimeMillis())
                adoptedRest = rest
                current.copy(
                    session = SessionProjection.project(remote, remaining),
                    pendingFinish = remaining.any { it.type == "finish" },
                    lastLoggedSetId = current.lastLoggedSetId?.takeUnless { forgetLoggedSet && it == operation.setId },
                    restEndsAtEpochMs = rest.deadlineMs,
                    restGeneration = rest.generation,
                    pausedRestRemainingMs = rest.pausedRemainingMs,
                    restDurationMs = rest.durationMs
                )
            }
        }
        if (updated != null && adoptedRest != null) {
            if (adoptedRest?.deadlineMs != null) WorkoutOngoingService.startRest(context, updated.session.name)
            else WorkoutOngoingService.update(context, updated.session.name)
        }
    }

    /**
     * The workout was finished or discarded in WorkoutApp. Its saved history belongs to the phone, so
     * the watch releases its queued edits for it and says how many were not added.
     */
    private fun closeSession(sessionId: String) {
        val released = store.pendingOperations().filter { it.sessionId == sessionId }
        val logged = released.filterNot(SyncMergePolicy::isDraft)
        val lostEdits = logged.count { it.type != "finish" }
        val values = LostEditSummary.list(logged, store.readSnapshot()?.unit ?: "kg")
        // Posted before anything is removed, so the values are readable even if the process dies mid-way.
        store.postNotice(when {
            lostEdits > 0 -> "This workout was closed in WorkoutApp, so ${countLabel(lostEdits, "change")} from the watch could not be added." +
                if (values.isEmpty()) "" else " Not saved: $values."
            released.any { it.type == "finish" } -> "WorkoutApp had already saved this workout."
            else -> "This workout was closed in WorkoutApp."
        })
        released.forEach { store.removeOperation(it.sequence) }
        val cleared = store.update { current, _ -> if (current?.session?.id == sessionId) null else current } == null
        if (cleared) WorkoutOngoingService.stop(context)
    }

    private fun countLabel(count: Int, noun: String) = "$count ${if (count == 1) noun else "${noun}s"}"

    companion object {
        private val REST_AUTHORITATIVE_OPERATIONS = setOf("pause", "resume", "rest")
        private const val MAX_REBASES_PER_SYNC = 3
        const val OFFLINE_MESSAGE = "Waiting for a connection to sync this workout."
    }
}

data class SyncOutcome(
    val finished: Boolean = false,
    val conflict: Boolean = false,
    val pending: Boolean = false,
    val message: String? = null,
    val sessionExpired: Boolean = false,
    val needsPairing: Boolean = false
) {
    /** WorkoutApp could not be reached; nothing was refused. */
    val offline: Boolean get() = pending && message == WorkoutSyncCoordinator.OFFLINE_MESSAGE

    /** Conflicts and lapsed pairing wait for the lifter; retrying them in the background cannot help. */
    val retryable: Boolean get() = pending && !conflict && !sessionExpired && !needsPairing
}
