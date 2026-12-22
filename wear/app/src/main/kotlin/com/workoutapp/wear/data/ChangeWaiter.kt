package com.workoutapp.wear.data

import android.os.SystemClock
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Waits for another device to change the workout. WorkoutApp holds the request and answers the moment
 * a change is saved, so the phone's set or rest is on the wrist without asking over and over.
 */
internal class ChangeWaiter(
    private val store: WorkoutStore,
    private val api: WorkoutGateway,
    private val clock: () -> Long = SystemClock::elapsedRealtime,
    /** The settings last read in full; an answer naming others means they must be read again. */
    private val knownSettings: () -> String? = { null },
    /** True when this watch holds nothing to show, as after its own finish was saved: the next read is due now. */
    private val unread: () -> Boolean = { false },
    /** When a queue WorkoutApp refused is next worth sending, on [clock]; there is nothing to do for it before. */
    private val nextSendAtMs: () -> Long = { 0L },
    private val pause: suspend (Long) -> Unit = { delay(it) },
    private val onResponse: () -> Unit = {},
    /** Applies a focus-only change from the phone without needing a full active workout read. */
    private val onFocusChanged: suspend (sessionId: String, exerciseId: String, updatedAt: String) -> Unit = { _, _, _ -> },
    /** Pushes a newer offline watch focus selection back to the server once connected. */
    private val onLocalFocusAhead: suspend (sessionId: String, exerciseId: String, updatedAt: String) -> Unit = { _, _, _ -> },
    /** Takes in the changed workout that came with the answer, so showing it needs no second request. */
    private val onChanged: suspend (WorkoutSession) -> Unit = {}
) {
    private val waiting = AtomicInteger()

    val isWaiting: Boolean get() = waiting.get() > 0

    /** True when the last answer said the settings read before still stand, so nothing is left to read. */
    @Volatile var settingsStand = false
        private set

    /**
     * True when there is something to read or send: a change elsewhere that did not come with the answer,
     * changed settings, or an edit made here still waiting. False once [maxMs] has passed. The watch's own edits and changes
     * shown straight from the answer need no further request, so they only start the wait again. Failures throw.
     */
    suspend fun await(maxMs: Long): Boolean {
        val until = clock() + maxMs
        waiting.incrementAndGet()
        settingsStand = false
        var earlyReplies = 0
        try {
            while (true) {
                val left = until - clock()
                // Less than the shortest question WorkoutApp takes is not worth waking the radio for.
                if (left < MIN_ASK_MS) return false
                if (hasPending()) {
                    // An edit on its way is usually there within a second; one that is not needs a retry.
                    val retryIn = maxOf(OWN_EDIT_MS, nextSendAtMs() - clock()).coerceAtMost(left)
                    withTimeoutOrNull(retryIn) { store.state.first { it.pending.isEmpty() } } ?: return true
                    continue
                }
                if (unread()) return true
                val knownSnapshot = store.readSnapshot()
                val known = knownSnapshot?.session
                val sinceFocusAt = knownSnapshot?.activeExerciseUpdatedAt ?: FocusPolicy.FOCUS_EPOCH
                val waitSeconds = (left / 1_000L).coerceIn(1L, MAX_WAIT_SECONDS).toInt()
                val askedAt = clock()
                val version = api.activeVersion(known?.id, known?.revision, waitSeconds, sinceFocusAt)
                val answeredAt = clock()
                onResponse()
                if (hasPending()) continue
                val shownSnapshot = store.readSnapshot()
                val shown = shownSnapshot?.session
                settingsStand = version.settings != null && version.settings == knownSettings()
                val settingsChanged = version.settings != null && !settingsStand
                if (version.id != shown?.id || (version.revision ?: 0) > (shown?.revision ?: 0)) {
                    version.session?.takeIf { it.active && it.id == shown?.id && it.id == version.id }?.let { onChanged(it) }
                    val now = store.readSnapshot()?.session
                    if (settingsChanged || version.id == null || now?.id != version.id || now.revision < (version.revision ?: 0)) return true
                    earlyReplies = 0
                    continue
                }
                if (version.id != null && version.id == shown?.id && shownSnapshot != null) {
                    val remoteFocusId = version.activeExerciseId
                    val remoteFocusAt = version.activeExerciseUpdatedAt
                    if (remoteFocusId != null && remoteFocusAt != null &&
                        FocusPolicy.isNewerFocus(remoteFocusAt, shownSnapshot.activeExerciseUpdatedAt)) {
                        onFocusChanged(version.id, remoteFocusId, remoteFocusAt)
                        if (settingsChanged) return true
                        // A focus this watch cannot show (its exercise is not here yet) falls through to the
                        // early-answer pause, or the next held ask would come straight back and spin.
                        if (store.readSnapshot()?.activeExerciseUpdatedAt == remoteFocusAt) {
                            earlyReplies = 0
                            continue
                        }
                    } else {
                        val localFocusId = shownSnapshot.activeExerciseId
                        val localFocusAt = shownSnapshot.activeExerciseUpdatedAt
                        if (localFocusId != null && localFocusAt != null &&
                            FocusPolicy.isNewerFocus(localFocusAt, remoteFocusAt)) {
                            runCatching { onLocalFocusAhead(version.id, localFocusId, localFocusAt) }
                        }
                    }
                }
                if (settingsChanged) return true
                // One early answer can be our own edit. A run of them means holding is unavailable.
                if (answeredAt - askedAt + EARLY_ANSWER_MARGIN_MS < waitSeconds * 1_000L) {
                    earlyReplies++
                    val retryMs = if (earlyReplies == 1) EARLY_PAUSE_MS else UNHELD_PAUSE_MS
                    val remaining = until - clock()
                    if (remaining >= MIN_ASK_MS) pause(retryMs.coerceAtMost(remaining))
                } else {
                    earlyReplies = 0
                }
            }
        } finally {
            waiting.decrementAndGet()
        }
    }

    private fun hasPending(): Boolean = store.state.value.pending.isNotEmpty()

    private companion object {
        const val MAX_WAIT_SECONDS = 15L
        const val MIN_ASK_MS = 1_000L
        const val OWN_EDIT_MS = 2_000L
        const val EARLY_ANSWER_MARGIN_MS = 500L
        const val EARLY_PAUSE_MS = 500L
        const val UNHELD_PAUSE_MS = 10_000L
    }
}
