package com.workoutapp.wear.service

import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.ContextCompat
import java.util.concurrent.atomic.AtomicInteger

/**
 * Asks for [WorkoutOngoingService] and ends it. Android closes the whole app when the service is stopped between
 * being asked for and reaching the foreground, as when a workout discarded on the phone is read right after it was
 * shown here. One that is still on its way is therefore left to arrive: it finds no workout stored and ends itself.
 */
internal object ServiceStarts {
    const val EXTRA_SESSION_NAME = "session-name"
    private const val TAG = "WorkoutOngoingService"
    private val onTheirWay = AtomicInteger()

    fun request(context: Context, action: String, sessionName: String) {
        val intent = Intent(context, WorkoutOngoingService::class.java).apply {
            this.action = action
            putExtra(EXTRA_SESSION_NAME, sessionName)
        }
        onTheirWay.incrementAndGet()
        try {
            ContextCompat.startForegroundService(context.applicationContext, intent)
        } catch (refused: IllegalStateException) {
            // Android 12+ refuses a foreground start from the background (for example a sync that
            // lands after the app closed). The persisted snapshot is intact, and the service is
            // started again the next time the app opens.
            arrived()
            Log.w(TAG, "Deferred the workout notification until the app is in the foreground.", refused)
        }
    }

    /** Call once a requested start has been answered with the foreground, or refused it. */
    fun arrived() { onTheirWay.updateAndGet { (it - 1).coerceAtLeast(0) } }

    /** Call after the workout is cleared from the store, which is what a start still on its way goes by. */
    fun stop(context: Context) {
        if (onTheirWay.get() > 0) return
        context.applicationContext.stopService(Intent(context, WorkoutOngoingService::class.java))
    }
}
