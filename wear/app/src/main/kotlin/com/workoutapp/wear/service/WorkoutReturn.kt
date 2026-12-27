package com.workoutapp.wear.service

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.workoutapp.wear.data.WorkoutStore
import com.workoutapp.wear.ui.elapsedWorkoutSeconds

/**
 * Puts the open workout back on the watch face once the process, or the whole watch, has gone. Only for
 * callers Android lets start a foreground service: an exact alarm, and the end of a boot or an update.
 */
internal object WorkoutReturn {
    /** A workout left open for longer than this is not being trained any more; it waits in the app. */
    const val STILL_TRAINING_SECONDS = 6 * 60 * 60L

    fun restore(context: Context) {
        if (WorkoutOngoingService.isRunning) return
        val snapshot = WorkoutStore.get(context.applicationContext).readSnapshot() ?: return
        if (!snapshot.session.active || snapshot.pendingFinish) return
        val trained = elapsedWorkoutSeconds(snapshot.session, System.currentTimeMillis()) ?: return
        if (trained < STILL_TRAINING_SECONDS) WorkoutOngoingService.start(context, snapshot.session.name)
    }

    /** Neither the service nor its alarm outlives a restart of the watch or an update of the app. */
    class Boot : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED) restore(context)
        }
    }
}
