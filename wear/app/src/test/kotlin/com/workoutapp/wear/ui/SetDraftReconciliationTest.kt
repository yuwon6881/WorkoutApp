package com.workoutapp.wear.ui

import com.workoutapp.wear.data.PendingOperation
import com.workoutapp.wear.data.SessionRest
import com.workoutapp.wear.data.WearGson
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSet
import com.workoutapp.wear.ui.FakeWorkouts.snapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SetDraftReconciliationTest {
    @Test
    fun untouchedPoundLoadKeepsFullCanonicalPrecision() {
        val model = activeSetModel(snapshot(unit = "lb"))
        val draft = SetDraft(model.startingReps, model.startingLoad, model.startingRir)
        val canonical = model.set!!.weightKg ?: model.set.suggestion!!.suggestedLoadKg!!
        assertEquals(kgToDisplay(canonical, "lb"), draft.loadForSubmission(model, "lb")!!, 0.0)
    }

    @Test
    fun remoteChangesUpdateUntouchedFieldsAndPreserveLocalRepsAndRunningTimer() {
        val model = activeSetModel(snapshot())
        val draft = SetDraft(model.startingReps, model.startingLoad, model.startingRir)
        draft.reps = 12
        draft.startTimer(1_000L)
        draft.reconcile(model.copy(startingReps = 9, startingLoad = 100.0, startingRir = "1", startingSeconds = 45))
        assertEquals(12, draft.reps)
        assertEquals(100.0, draft.load!!, 0.0)
        assertEquals("1", draft.rir)
        assertTrue(draft.timing)
    }

    @Test
    fun conflictComparisonUsesTimeAndHonorsHiddenRir() {
        val timed = conflictSetLines(WorkoutSet(durationSeconds = 45, rir = "2"), "kg", true, true)
        assertEquals(listOf(formatSetSeconds(45)), timed.main)
        assertTrue(timed.extra.isEmpty())
        assertTrue(conflictSetLines(WorkoutSet(reps = 8, rir = "2"), "kg", false, false).extra.isEmpty())
    }

    @Test
    fun workoutConflictSummarisesLoggedSetsInsteadOfRevisions() {
        val session = snapshot().session
        val done = session.exercises.sumOf { exercise -> exercise.sets.count { it.done } }
        val total = session.exercises.sumOf { it.sets.size }
        assertEquals(listOf("$done/$total sets logged", "$done/$total sets"), loggedSetsSummary(session))
    }

    @Test
    fun conflictSetStepsDownToLifterShorthandAndKeepsEffortOnItsOwnLine() {
        val lines = conflictSetLines(WorkoutSet(reps = 9, weightKg = 77.5, rir = "3"), "kg", true, false)
        assertEquals(listOf("9\u00A0reps · 77.5\u00A0kg", "9 × 77.5\u00A0kg"), lines.main)
        assertEquals(listOf("RIR\u00A03"), lines.extra)
        // Unknown values stay unknown rather than turning into zero.
        val empty = conflictSetLines(WorkoutSet(), "kg", true, false)
        assertEquals(listOf("Nothing entered"), empty.main)
        assertEquals(listOf("No RIR"), empty.extra)
    }

    @Test
    fun setConflictComparesTheEditInQuestionAndSaysWhichSideIsLogged() {
        val base = snapshot().session
        val setId = base.exercises.first().sets[1].id
        fun WorkoutSession.with(change: (WorkoutSet) -> WorkoutSet) = copy(exercises = exercises.map { exercise ->
            exercise.copy(sets = exercise.sets.map { if (it.id == setId) change(it) else it })
        })
        val undo = PendingOperation(1, "op-undo", "set", base.id, setId, 7,
            """{"weightKg":80.0,"reps":8,"rir":"2","done":false}""", WearGson.toJson(base), "2026-09-25T10:00:00Z", true)
        // Logged again with other values after the undo that WorkoutApp questions.
        val shown = snapshot(session = base.with { it.copy(reps = 5, done = true) }, conflictOperationId = "op-undo",
            conflictSession = base.with { it.copy(reps = 9, done = true) })

        val (app, watch) = conflictSides(shown, undo)

        assertEquals(9, app?.set?.reps)
        assertEquals("What Keep watch would send", 8, watch?.set?.reps)
        assertEquals(false, watch?.set?.done)
        val lines = conflictSetLines(watch?.set, "kg", true, false, showLogged = true)
        assertEquals(listOf("Not\u00A0logged · RIR\u00A02", "Not\u00A0logged"), lines.extra)
        assertEquals(listOf("Logged"), conflictSetLines(app?.set, "kg", false, false, showLogged = true).extra)
    }

    @Test
    fun conflictNamesAWarmupLoadAsItWasEntered() {
        val set = WorkoutSet(id = "w1", weightKg = 20.0, reps = 8, warmup = true, resistanceMode = "bodyweight")
        val side = ConflictSide(WorkoutExercise(id = "press", name = "Chest Press", weightBasis = "per_side", sets = listOf(set)), set)
        assertEquals("external", side.loadMode)
        assertEquals("8\u00A0reps · 20\u00A0kg/side", conflictSetLines(set, "kg", false, false, "per_side", side.loadMode).main.first())
    }

    @Test
    fun restAndTimingConflictsDescribeTheirActualActions() {
        val snap = snapshot()
        val restOp = PendingOperation(1, "op-rest", "rest", snap.session.id, null, 7, """{"action":"extend","seconds":30}""", "{}", "2026-09-25T10:00:00Z", true)
        val remoteRest = snap.session.copy(rest = SessionRest(generation = "g2", status = "paused", pausedRemainingMs = 45_000L))
        val (remoteLines, watchLines) = conflictSessionLines(snap, restOp, remoteRest)
        assertEquals(listOf("Rest paused"), remoteLines.main)
        assertEquals(listOf("0:45"), remoteLines.extra)
        assertEquals(listOf("Rest +30 s"), watchLines.main)

        val pauseOp = PendingOperation(2, "op-pause", "pause", snap.session.id, null, 7, "{}", "{}", "2026-09-25T10:00:00Z", true)
        val (remotePause, watchPause) = conflictSessionLines(snap, pauseOp, snap.session.copy(pausedAt = "2026-09-25T10:01:00Z"))
        assertEquals(listOf("Paused"), remotePause.main)
        assertEquals(listOf("Paused"), watchPause.main)
    }
}
