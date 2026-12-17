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
    private val clock: () -> Long = SystemClock::elapsedRealtime,
    /** Takes in the changed workout that came with the answer, so showing it needs no second request. */
    private val onChanged: suspend (WorkoutSession) -> Unit = {}
) {
    private val waiting = AtomicInteger()

    val isWaiting: Boolean get() = waiting.get() > 0

    /**
     * True when there is something to read or send: a change elsewhere that did not come with the answer,
     * or an edit made here still waiting. False once [maxMs] has passed. The watch's own edits and changes
     * shown straight from the answer need no further request, so they only start the wait again. Failures throw.
     */
    suspend fun await(maxMs: Long): Boolean {
        val until = clock() + maxMs
        waiting.incrementAndGet()
        try {
            while (true) {
                val left = until - clock()
                // Less than the shortest question WorkoutApp takes is not worth waking the radio for.
                if (left < MIN_ASK_MS) return false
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
                if (version.id != shown?.id || (version.revision ?: 0) > (shown?.revision ?: 0)) {
                    version.session?.takeIf { it.active && it.id == shown?.id && it.id == version.id }?.let { onChanged(it) }
                    val now = store.readSnapshot()?.session
                    if (version.id != null && now?.id == version.id && now.revision >= (version.revision ?: 0)) continue
                    return true
                }
                // Answered early with nothing new: the edit just sent from here, or a server that did not hold.
                if (clock() - askedAt < EARLY_ANSWER_MS) delay(EARLY_PAUSE_MS)
            }
        } finally {
            waiting.decrementAndGet()
        }
    }

    private companion object {
        const val MAX_WAIT_SECONDS = 15L
        const val MIN_ASK_MS = 1_000L
        const val OWN_EDIT_MS = 2_000L
        const val OWN_EDIT_CHECK_MS = 200L
        const val EARLY_ANSWER_MS = 500L
        const val EARLY_PAUSE_MS = 500L
    }
}
