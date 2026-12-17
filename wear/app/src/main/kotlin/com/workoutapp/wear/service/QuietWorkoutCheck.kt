package com.workoutapp.wear.service

import android.app.AlarmManager
import android.content.Context
import android.os.Handler
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Wakes a sleeping watch for a moment, about once a minute, to ask WorkoutApp what changed. Once the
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
        alarms.setExact(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + awakeMs + INTERVAL_MS, TAG, onAlarm, handler)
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
    }
}
