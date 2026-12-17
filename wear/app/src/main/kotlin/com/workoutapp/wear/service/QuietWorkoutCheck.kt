package com.workoutapp.wear.service

import android.app.AlarmManager
import android.content.Context
import android.os.Handler
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import com.workoutapp.wear.data.RestPolicy
import com.workoutapp.wear.data.WorkoutSnapshot
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Wakes a sleeping watch for a moment, once a minute or sooner, to ask WorkoutApp what changed. Once the
 * workout has been quiet for a while the CPU may sleep, which stops the service's own polling: without
 * this a rest started on the phone would end unannounced. A whole quiet minute costs one short request.
 *
 * Call it on the main thread. An alarm with a listener needs no exact-alarm permission and ends with the process.
 */
internal class QuietWorkoutCheck(
    context: Context,
    private val handler: Handler,
    private val scope: CoroutineScope,
    /** How long nothing has changed; a workout left open and forgotten is no longer asked about. */
    private val quietMs: () -> Long,
    /** How long to sleep between looks: short enough to find any rest the workout can start before it ends. */
    private val intervalMs: () -> Long = { INTERVAL_MS },
    private val ask: suspend () -> Unit
) {
    private val alarms = context.getSystemService(AlarmManager::class.java)
    private val wakeLock = context.getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "WorkoutWear:check").apply { setReferenceCounted(false) }
    private var armed = false
    private var stopped = false
    private val onAlarm = AlarmManager.OnAlarmListener { check() }

    /** The watch stays up for [awakeMs] anyway; the first check comes a while after that. */
    fun scheduleAfter(awakeMs: Long) {
        cancel()
        if (stopped) return
        armed = true
        alarms.setExact(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + awakeMs + intervalMs(), TAG, onAlarm, handler)
    }

    /** Takes a forgotten workout up again; one still being looked in on keeps its own time. */
    fun resume() {
        if (!armed) scheduleAfter(0L)
    }

    fun cancel() {
        armed = false
        alarms.cancel(onAlarm)
    }

    fun stop() {
        stopped = true
        cancel()
        if (wakeLock.isHeld) wakeLock.release()
    }

    private fun check() {
        armed = false
        if (stopped) return
        wakeLock.acquire(AWAKE_MS)
        scope.launch {
            try {
                withTimeoutOrNull(ASK_MS) { ask() }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                Log.d(TAG, "Check skipped: ${failure.message}")
            }
            // Posted behind any change just taken in, which holds the CPU for itself and sets the next check.
            handler.post {
                if (wakeLock.isHeld) wakeLock.release()
                if (!armed && quietMs() < FORGOTTEN_AFTER_MS) scheduleAfter(0L)
            }
        }
    }

    internal companion object {
        private const val TAG = "WorkoutQuietCheck"
        const val INTERVAL_MS = 60_000L
        const val FORGOTTEN_AFTER_MS = 60 * 60_000L
        private const val ASK_MS = 15_000L
        private const val AWAKE_MS = 20_000L
        /** Waking more often than this costs more than a rest so short is worth. */
        private const val SHORTEST_INTERVAL_MS = 20_000L
        /** What is left of a rest found as late as it can be, for the question to be answered in. */
        private const val FOUND_WITH_MS = 10_000L

        /** A rest that starts just after one look has to be found by the next, so the shortest one sets the pace. */
        fun intervalFor(snapshot: WorkoutSnapshot?): Long {
            if (snapshot == null || snapshot.session.pausedAt != null) return INTERVAL_MS
            val shortest = RestPolicy.shortestRestSeconds(snapshot.session, snapshot.defaultRestSeconds) ?: return INTERVAL_MS
            return (shortest * 1_000L - FOUND_WITH_MS).coerceIn(SHORTEST_INTERVAL_MS, INTERVAL_MS)
        }
    }
}
