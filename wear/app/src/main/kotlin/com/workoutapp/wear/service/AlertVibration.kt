package com.workoutapp.wear.service

import android.content.Context
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

/** Two pulses at the watch's normal strength for a rest ending or a timed set reaching its target. */
internal val ALERT_PATTERN = longArrayOf(0, 300, 150, 300)

private const val LATEST_ALERT_MS = 60_000L

/**
 * True while an alert due at [deadlineEpochMs] is still worth giving. Much later it says nothing useful: a
 * watch restarted mid-rest must not buzz for that rest when the app is next opened.
 */
fun alertStillMatters(deadlineEpochMs: Long, nowEpochMs: Long = System.currentTimeMillis()): Boolean =
    nowEpochMs - deadlineEpochMs < LATEST_ALERT_MS

/**
 * Buzzes the wrist, marked as an alarm: it is a timer the lifter started. Android drops unmarked
 * vibrations from an app that is off screen, which is exactly when most rests end, and silences
 * notification ones on battery saver, in silent mode or with notification vibration turned off.
 */
fun vibrateAlert(context: Context) {
    val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        context.getSystemService(VibratorManager::class.java)?.defaultVibrator
    } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Vibrator::class.java)
    }
    if (vibrator?.hasVibrator() != true) return
    val effect = VibrationEffect.createWaveform(ALERT_PATTERN, -1)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
    } else {
        @Suppress("DEPRECATION")
        vibrator.vibrate(effect, AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build())
    }
}
