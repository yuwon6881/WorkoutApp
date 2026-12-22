package com.workoutapp.wear.data

import java.util.UUID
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
internal class WorkoutStarter(private val newId: () -> String = { UUID.randomUUID().toString() }) {
    private val next = MutableStateFlow<UpNext?>(null)
    /** The start that has had no answer yet, by workout, so pressing again asks for the same one. */
    private var attempt: Pair<String, String>? = null

    /** Null until WorkoutApp has been asked with no workout open. */
    val upNext: StateFlow<UpNext?> get() = next

    /** Call after the workout itself is shown or cleared, so the idle screen never loses its words as it leaves. */
    fun heard(answer: ActiveWorkoutResponse) {
        next.value = if (answer.session == null) UpNext(answer.next) else null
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
            ask(workout.templateId, mutationId)
        } catch (refused: ApiFailure) {
            if (refused.statusCode < 500) attempt = null
            if (refused.statusCode != 409) throw refused
            return read() ?: throw refused
        }
        attempt = null
        return take(answer)
    }
}
