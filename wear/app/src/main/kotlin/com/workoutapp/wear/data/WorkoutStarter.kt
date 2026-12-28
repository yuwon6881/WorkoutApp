package com.workoutapp.wear.data

import java.net.SocketTimeoutException
import java.util.UUID
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** The workout WorkoutApp would start next; [week] is null for one outside a program. */
data class NextWorkout(val templateId: String = "", val name: String = "Workout", val week: Int? = null, val exerciseCount: Int = 0)

/** What WorkoutApp last said is next: [workout] is null when nothing is planned. */
data class UpNext(val workout: NextWorkout?)

/**
 * Offers the next workout and starts it. Starting is the one thing that needs WorkoutApp there and then: the
 * loads and reps to aim for are worked out by the server as it starts.
 */
internal class WorkoutStarter(
    private val pause: suspend (ms: Long) -> Unit = { delay(it) },
    private val newId: () -> String = { UUID.randomUUID().toString() }
) {
    private val next = MutableStateFlow<UpNext?>(null)
    /** The start that has had no answer yet, by workout, so pressing again asks for the same one. */
    private var attempt: Pair<String, String>? = null

    /** Null until WorkoutApp has been asked with no workout open. */
    val upNext: StateFlow<UpNext?> get() = next

    /** Call after the workout itself is shown or cleared, so the idle screen never loses its words as it leaves. */
    fun heard(answer: ActiveWorkoutResponse) {
        next.value = if (answer.session == null) UpNext(answer.next) else null
        // An open workout answers the start that was still waiting. Kept, it would be asked for again when the
        // same day comes round, and be refused as a workout already finished.
        if (answer.session != null) attempt = null
    }

    fun forget() {
        next.value = null
        attempt = null
    }

    /**
     * Asks for [workout] to be started and hands the answer to [take]. WorkoutApp refuses when a workout is already open or
     * another one is next, so [read] then brings what it has: an open workout is joined, and otherwise the
     * refusal is shown above the workout that is next now.
     */
    suspend fun <T : Any> start(
        workout: NextWorkout,
        ask: suspend (templateId: String, mutationId: String) -> ActiveWorkoutResponse,
        take: suspend (ActiveWorkoutResponse) -> T?,
        read: suspend () -> T?
    ): T? {
        val mutationId = attempt?.takeIf { it.first == workout.templateId }?.second ?: newId()
        attempt = workout.templateId to mutationId
        val answer = try {
            whileWaking { ask(workout.templateId, mutationId) }
        } catch (refused: ApiFailure) {
            if (refused.statusCode < 500 && refused.statusCode != BUSY) attempt = null
            if (refused.statusCode != 409) throw refused
            return read() ?: throw refused
        }
        attempt = null
        return take(answer)
    }

    /**
     * The first question of the day often finds WorkoutApp asleep: it answers late, or its host answers for it.
     * Every try is the same start, so one whose answer was lost is never made twice. With no connection at all
     * there is nothing to wake, and the lifter is told at once.
     */
    private suspend fun <T> whileWaking(ask: suspend () -> T): T {
        var timedOut = false
        for (wait in WAKING_MS) {
            try {
                return ask()
            } catch (unreached: UnreachableException) {
                // The host's page while WorkoutApp starts.
            } catch (late: SocketTimeoutException) {
                // This one takes half a minute to notice, so it gets one more try and no longer.
                if (timedOut) throw late
                timedOut = true
            } catch (refused: ApiFailure) {
                if (refused.statusCode < 500 && refused.statusCode != BUSY) throw refused
            }
            pause(wait)
        }
        return ask()
    }

    internal companion object {
        /** Between the tries, about twenty seconds in all. */
        val WAKING_MS = longArrayOf(1_500, 3_000, 6_000, 10_000)
        /** Too many requests: the start was not looked at yet. */
        private const val BUSY = 429
    }
}
