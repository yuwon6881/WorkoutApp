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
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * Gets queued edits to WorkoutApp. The app sends at once, so the phone shows a set within a second or
 * two; background work is the fallback that survives a closed app or a lost connection.
 */
internal class SyncDispatcher(private val context: Context, private val send: suspend () -> Unit) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** Call after every local edit. */
    fun sendNow() {
        // Replacing any waiting sync means a retry sitting in a long backoff after an offline stretch
        // does not hold a fresh edit back; mutation ids make an interrupted send safe.
        schedule(ExistingWorkPolicy.REPLACE)
        scope.launch {
            try {
                send()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // The edit stays queued and the scheduled work sends it.
            }
        }
    }

    /**
     * Call after a sync that could not finish. Work already waiting is kept along with its backoff:
     * replacing it here would restart it at once, and from inside the worker it would cancel that worker
     * and start another, so a server answering with errors was asked again without a pause.
     */
    fun ensureRetry() = schedule(ExistingWorkPolicy.KEEP)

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
