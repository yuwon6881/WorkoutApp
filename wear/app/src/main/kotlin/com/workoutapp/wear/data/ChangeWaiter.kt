package com.workoutapp.wear.data

import android.os.SystemClock
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.delay

/**
 * Waits for another device to change the workout. WorkoutApp holds the request and answers the moment
 * a change is saved, so the phone's set or rest is on the wrist without asking over and over.
 */
internal class ChangeWaiter(
    private val store: WorkoutStore,
    private val api: WorkoutGateway,
    private val clock: () -> Long = SystemClock::elapsedRealtime
) {
    private val waiting = AtomicInteger()

    val isWaiting: Boolean get() = waiting.get() > 0

    /**
     * True when the workout changed elsewhere, or an edit made here still has to be sent; false when
     * [maxMs] passed quietly. The watch's own edits move the workout on too, but they are already on
     * screen, so they only start the wait again. Failures throw.
     */
    suspend fun await(maxMs: Long): Boolean {
        val until = clock() + maxMs
        waiting.incrementAndGet()
        try {
            while (true) {
                val left = until - clock()
                if (left <= 0) return false
                if (store.pendingOperations().isNotEmpty()) {
                    // An edit on its way is usually there within a second; one that is not needs a retry.
                    val giveUpAt = clock() + minOf(left, OWN_EDIT_MS)
                    while (store.pendingOperations().isNotEmpty()) {
                        if (clock() >= giveUpAt) return true
                        delay(OWN_EDIT_CHECK_MS)
                    }
                    continue
                }
                val known = store.readSnapshot()?.session
                val askedAt = clock()
                val version = api.activeVersion(known?.id, known?.revision, (left / 1_000L).coerceIn(1L, MAX_WAIT_SECONDS).toInt())
                if (store.pendingOperations().isNotEmpty()) continue
                val shown = store.readSnapshot()?.session
                if (version.id != shown?.id || (version.revision ?: 0) > (shown?.revision ?: 0)) return true
                // Answered early with nothing new: the edit just sent from here, or a server that did not hold.
                if (clock() - askedAt < EARLY_ANSWER_MS) delay(EARLY_PAUSE_MS)
            }
        } finally {
            waiting.decrementAndGet()
        }
    }

    private companion object {
        const val MAX_WAIT_SECONDS = 15L
        const val OWN_EDIT_MS = 2_000L
        const val OWN_EDIT_CHECK_MS = 200L
        const val EARLY_ANSWER_MS = 500L
        const val EARLY_PAUSE_MS = 500L
    }
}
