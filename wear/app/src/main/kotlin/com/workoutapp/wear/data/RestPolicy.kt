package com.workoutapp.wear.data

data class NextSet(val exercise: WorkoutExercise, val set: WorkoutSet)

object RestPolicy {
    /**
     * Mirrors `restAppliesAfter` in the phone's `restRules.ts`, so one set logged on either device
     * starts the same shared rest: only the last warm-up before working sets rests among warm-ups;
     * no rest starts after the final remaining set of a planned workout (an empty workout still rests);
     * working sets otherwise rest
     * except for the immediate hand-off to the next superset partner.
     */
    fun shouldRestAfter(session: WorkoutSession, exerciseId: String, setId: String): Boolean {
        val currentExercise = session.exercises.firstOrNull { it.id == exerciseId } ?: return false
        val currentSetIndex = currentExercise.sets.indexOfFirst { it.id == setId }
        if (currentSetIndex < 0) return false
        val currentSet = currentExercise.sets[currentSetIndex]
        // An empty workout adds each set by hand, so its last set so far still rests, as on the phone.
        val next = nextSet(session, exerciseId, setId) ?: return session.isAdHoc
        if (isWarmup(currentExercise, currentSet, currentSetIndex)) return !isWarmup(next.exercise, next.set)
        val currentGroup = supersetGroup(currentExercise.sequenceGroup)
        val nextGroup = supersetGroup(next.exercise.sequenceGroup)
        val nextSetIndex = next.exercise.sets.indexOfFirst { it.id == next.set.id }
        return !(currentGroup.isNotEmpty() && currentGroup == nextGroup && currentExercise.id != next.exercise.id &&
            currentSetIndex == nextSetIndex &&
            supersetOrder(currentExercise.sequenceGroup, currentExercise.position) <
            supersetOrder(next.exercise.sequenceGroup, next.exercise.position))
    }

    /**
     * Whether reopening a set (Undo) leaves the running rest alone: it ends only a rest this watch
     * started. One the phone started (the server records who started each rest) belongs to a later
     * set; the phone's own untick never ends a rest either. Logging a set decides on its own.
     */
    fun undoKeepsRest(logging: Boolean, rest: SessionRest?, deviceId: String): Boolean =
        !logging && rest?.originDeviceId != deviceId

    /**
     * How long to rest after this set, matching the phone: the exercise's own rest timer, else the
     * rest its plan gives this set, else the account default.
     */
    fun restSecondsAfter(exercise: WorkoutExercise, set: WorkoutSet, accountDefault: Int): Int {
        val setIndex = exercise.sets.indexOfFirst { it.id == set.id }.takeIf { it >= 0 } ?: set.position
        return exercise.restSeconds ?: exercise.prescription.getOrNull(setIndex)?.restSeconds ?: accountDefault
    }

    /** The shortest rest a set still to be logged can start, or null when none can. */
    fun shortestRestSeconds(session: WorkoutSession, accountDefault: Int): Int? = session.exercises
        .flatMap { exercise -> exercise.sets.filter { !it.done }.map { restSecondsAfter(exercise, it, accountDefault) } }
        .filter { it > 0 }.minOrNull()

    /**
     * The length the countdown bar is drawn against after adding time: the most the rest has had left, in whole
     * seconds, as the server and the phone count it. Adding up every +30 would leave the bar short after a −30.
     */
    fun extendedLength(lengthMs: Long?, leftMs: Long): Long = maxOf(lengthMs ?: 0L, (leftMs + 999) / 1_000 * 1_000)

    /**
     * Where the lifter is after another device logged a set: the exercise that set leads to, as if it had
     * been logged here. Null when nothing was logged elsewhere, so an exercise picked on the watch stays.
     */
    fun followedExerciseId(before: WorkoutSession, after: WorkoutSession): String? {
        val open = before.exercises.flatMap { it.sets }.filter { !it.done }.map { it.id }.toSet()
        val exercise = after.exercises.lastOrNull { row -> row.sets.any { it.done && it.id in open } } ?: return null
        return nextExerciseId(after, exercise.id, exercise.sets.last { it.done && it.id in open }.id)
    }

    /**
     * The set a lifter moves to after this one, in session order: the next superset partner first,
     * then the rest of this exercise, then later exercises (wrapping to any earlier skipped ones).
     * Null after the session's final remaining set.
     */
    fun nextSet(session: WorkoutSession, exerciseId: String, setId: String): NextSet? {
        val currentExercise = session.exercises.firstOrNull { it.id == exerciseId } ?: return null
        val setIndex = currentExercise.sets.indexOfFirst { it.id == setId }
        if (setIndex < 0) return null

        val currentGroup = supersetGroup(currentExercise.sequenceGroup)
        if (currentGroup.isNotEmpty()) {
            val partners = session.exercises.filter { supersetGroup(it.sequenceGroup) == currentGroup }
                .sortedBy { supersetOrder(it.sequenceGroup, it.position) }
            val partnerIndex = partners.indexOfFirst { it.id == currentExercise.id }
            if (partners.size > 1) {
                for (partner in partners.drop(partnerIndex + 1)) {
                    val candidate = partner.sets.getOrNull(setIndex)?.takeIf { !it.done }
                    if (candidate != null) return NextSet(partner, candidate)
                }

                // Finish the group in round order, even if some sets were skipped or removed.
                val pending = partners.mapNotNull { partner ->
                    val index = partner.sets.indexOfFirst { !it.done && it.id != setId }
                    if (index < 0) null else index to NextSet(partner, partner.sets[index])
                }.minByOrNull { it.first }
                if (pending != null) return pending.second
            }
        }

        for (index in setIndex + 1 until currentExercise.sets.size) {
            val candidate = currentExercise.sets[index]
            if (!candidate.done) return NextSet(currentExercise, candidate)
        }
        val exercisePosition = session.exercises.indexOfFirst { it.id == currentExercise.id }
        val total = session.exercises.size
        for (offset in 1 until total) {
            val exercise = session.exercises[(exercisePosition + offset) % total]
            val candidate = exercise.sets.firstOrNull { !it.done }
            if (candidate != null) return NextSet(exercise, candidate)
        }
        return null
    }

    /** A rest deadline with time taken off; null when the cut reaches the present, which ends the rest. */
    fun shortenedDeadline(endsAtEpochMs: Long, seconds: Int, nowEpochMs: Long): Long? {
        val shortened = endsAtEpochMs - seconds * 1_000L
        return if (shortened <= nowEpochMs) null else shortened
    }

    /** Where the set page should go next: the next set in order, else anything skipped earlier. */
    fun nextExerciseId(session: WorkoutSession, exerciseId: String, setId: String): String =
        nextSet(session, exerciseId, setId)?.exercise?.id
            ?: session.exercises.firstOrNull { row -> row.sets.any { !it.done } }?.id
            ?: exerciseId

    /** The superset position the phone shows (A1, A2), or null when the exercise has no partner. */
    fun supersetLabel(session: WorkoutSession, exercise: WorkoutExercise): String? {
        val group = supersetGroup(exercise.sequenceGroup).takeIf { it.isNotEmpty() } ?: return null
        val partners = session.exercises.filter { supersetGroup(it.sequenceGroup) == group }
            .sortedBy { supersetOrder(it.sequenceGroup, it.position) }
        if (partners.size < 2) return null
        val index = partners.indexOfFirst { it.id == exercise.id }
        return if (index < 0) null else group + (index + 1)
    }

    private fun supersetGroup(value: String?): String = value?.trim()?.let {
        Regex("^[A-Za-z]+").find(it)?.value?.uppercase()
    }.orEmpty()

    private fun supersetOrder(value: String?, position: Int): Int =
        value?.let { Regex("\\d+").find(it)?.value?.toIntOrNull() } ?: (position + 1)

    private fun isWarmup(exercise: WorkoutExercise, set: WorkoutSet, setIndex: Int? = null): Boolean {
        val index = setIndex ?: exercise.sets.indexOfFirst { it.id == set.id }.takeIf { it >= 0 } ?: set.position
        return set.warmup || exercise.prescription.getOrNull(index)?.warmup == true
    }
}
