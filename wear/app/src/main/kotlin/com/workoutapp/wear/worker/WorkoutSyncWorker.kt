package com.workoutapp.wear.worker

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.workoutapp.wear.data.WorkoutRepository
import kotlin.coroutines.cancellation.CancellationException

class WorkoutSyncWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result {
        val outcome = try {
            WorkoutRepository.get(applicationContext).syncPending(fromWorker = true)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: Exception) {
            return Result.retry()
        }
        return if (outcome.retryable) Result.retry() else Result.success()
    }
}
