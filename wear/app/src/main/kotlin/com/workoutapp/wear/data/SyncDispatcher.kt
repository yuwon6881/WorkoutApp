package com.workoutapp.wear.data

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.workoutapp.wear.worker.WorkoutSyncWorker
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * Gets queued edits to WorkoutApp. The app sends at once, so the phone shows a set within a second or
 * two; background work is the fallback that survives a closed app or a lost connection.
 */
internal class SyncDispatcher(private val context: Context, private val send: suspend () -> Unit) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    /** Set once the queue was sent: work still waiting belongs to an outage that is over, and so does its backoff. */
    @Volatile private var settled = false
    private val turn = Mutex()
    /** A send that has not started yet takes every edit queued before it does, so one waiting is enough. */
    private val waiting = AtomicBoolean()

    /**
     * Call after every local edit. It is sent directly once, so it never waits behind an old backoff, and
     * background work is left alone: restarting it for each edit had a busy server asked again without a pause.
     * Edits made while another is being sent share the next send, so a few quick taps on a lost connection
     * cost one more attempt and not a timeout each.
     */
    fun sendNow() {
        if (!waiting.compareAndSet(false, true)) return
        scope.launch {
            turn.withLock {
                waiting.set(false)
                try {
                    send()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // The edit stays queued; ensure background work retries when connectivity returns.
                    ensureRetry()
                }
            }
        }
    }

    /**
     * Call after a sync that could not finish. Work already waiting is kept along with its backoff:
     * replacing it here would restart it at once, and from inside the worker it would cancel that worker
     * and start another, so a server answering with errors was asked again without a pause. Only work left
     * over from before the queue was last sent is replaced.
     */
    fun ensureRetry() {
        val leftover = settled
        settled = false
        schedule(if (leftover) ExistingWorkPolicy.REPLACE else ExistingWorkPolicy.KEEP)
    }

    /**
     * Call from the background work when its own sync could not finish. It retries with its own backoff,
     * so it is not replaced (from inside the worker that would cancel it and run another at once), and it
     * belongs to this outage, so it is no longer left over.
     */
    fun retryingInWorker() { settled = false }

    /** Call when nothing is left to send. */
    fun markSettled() { settled = true }

    private fun schedule(policy: ExistingWorkPolicy) {
        val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
        val request = OneTimeWorkRequestBuilder<WorkoutSyncWorker>()
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, SYNC_BACKOFF_SECONDS, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(SYNC_WORK, policy, request)
    }

    internal companion object {
        const val SYNC_WORK = "workout-wear-sync"
        private const val SYNC_BACKOFF_SECONDS = 15L
    }
}
