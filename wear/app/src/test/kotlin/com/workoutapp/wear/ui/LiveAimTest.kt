package com.workoutapp.wear.ui

import com.workoutapp.wear.data.Progression
import com.workoutapp.wear.data.SetPrescription
import com.workoutapp.wear.data.SetSuggestion
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSet
import com.workoutapp.wear.ui.FakeWorkouts.snapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Expected values come from the phone's `withLiveAdjustment` (`web/src/lib/liveAdjustment.ts`) run on
 * the same sessions, so a workout logged from the wrist steers its later sets as the phone would.
 */
class LiveAimTest {
    private val plan = SetPrescription(repMin = 8, repMax = 10, rir = "2")
    private val history = SetSuggestion(suggestedLoadKg = 100.0, suggestedReps = 8, sourceSessionId = "s0", sourceDate = "2026-12-01")

    private fun set(i: Int, weightKg: Double? = 100.0, reps: Int? = 8, rpe: Double? = 8.0, rir: String? = "2", done: Boolean = false,
                    suggestion: SetSuggestion? = history) =
        WorkoutSet(id = "s$i", position = i, weightKg = weightKg, reps = reps, rpe = rpe, rir = rir, done = done, suggestion = suggestion)

    private fun exercise(sets: List<WorkoutSet>, prescription: List<SetPrescription> = List(sets.size) { plan },
                         loadModel: String = "external", name: String = "Bench Press") =
        WorkoutExercise(id = "e", name = name, loadModel = loadModel, loadStepKg = 2.5, prescription = prescription, sets = sets)

    private fun aim(exercise: WorkoutExercise, referenceKg: Double? = null) =
        LiveAim.aimedSets(exercise, trackRir = true, referenceKg = referenceKg, unit = "kg")

    private fun assertAim(expected: AimedInputs, actual: AimedInputs?) = assertEquals(expected, actual)

    @Test
    fun aHarderSetThanPlannedLightensTheRest() {
        val aimed = aim(exercise(listOf(set(0, reps = 6, rpe = 9.0, rir = "1", done = true), set(1), set(2))))
        assertAim(AimedInputs(92.5, 8, 8.0, "2"), aimed[1])
        assertAim(AimedInputs(92.5, 8, 8.0, "2"), aimed[2])
    }

    @Test
    fun anEasierSetCarriesPartOfItsSurplus() {
        val aimed = aim(exercise(listOf(set(0, reps = 10, rpe = 6.0, rir = "4", done = true), set(1), set(2))))
        assertAim(AimedInputs(102.5, 10, 8.0, "2"), aimed[1])
        assertAim(AimedInputs(102.5, 10, 8.0, "2"), aimed[2])
    }

    @Test
    fun aFasterFadeThanPlannedIsCarriedForward() {
        val aimed = aim(exercise(listOf(set(0, done = true), set(1, reps = 7, rpe = 9.0, rir = "1", done = true), set(2), set(3))))
        assertAim(AimedInputs(90.0, 8, 8.0, "2"), aimed[2])
        assertAim(AimedInputs(85.0, 8, 8.0, "2"), aimed[3])
    }

    @Test
    fun aTechniqueSetFollowsTheStraightSetBeforeIt() {
        val drop = plan.copy(notes = "Drop set")
        val aimed = aim(exercise(listOf(set(0, weightKg = 105.0, done = true), set(1), set(2)), listOf(plan, plan, drop)))
        assertAim(AimedInputs(100.0, 9, 8.0, "2"), aimed[1])
        // Its own reps and effort stay as planned, so it needs no change and keeps the server's values.
        assertTrue(2 !in aimed)
    }

    @Test
    fun pauseAndTempoSetsKeepTheirOwnLoadWhileOtherTechniquesFollow() {
        val hard = set(0, reps = 6, rpe = 9.0, rir = "1", done = true)
        for (note in listOf("Drop set", "Myo-reps", "Lengthened partials")) {
            val aimed = aim(exercise(listOf(hard, set(1), set(2)), listOf(plan, plan, plan.copy(notes = note))))
            assertAim(AimedInputs(92.5, 8, 8.0, "2"), aimed[2])
        }
        for (note in listOf("Pause set", "Tempo set")) {
            val aimed = aim(exercise(listOf(hard, set(1), set(2)), listOf(plan, plan, plan.copy(notes = note))))
            assertAim(AimedInputs(92.5, 8, 8.0, "2"), aimed[1])
            assertTrue(note, 2 !in aimed)
        }
    }

    @Test
    fun aSetForMaxRepsMovesWithTheStraightSetsItStartedLevelWith() {
        val open = SetPrescription(repMin = 0, repMax = 0, repsText = "AMRAP", rir = "0")
        val plans = listOf(plan, plan, open)
        val hard = set(0, reps = 6, rpe = 9.0, rir = "1", done = true)
        val aimed = aim(exercise(listOf(hard, set(1), set(2, reps = null, rpe = 10.0, rir = "0")), plans))
        assertAim(AimedInputs(92.5, 8, 8.0, "2"), aimed[1])
        assertAim(AimedInputs(92.5, null, 10.0, "0"), aimed[2])

        // A load of its own, from the program or the lifter, stays.
        val lighter = history.copy(suggestedLoadKg = 80.0)
        assertTrue(2 !in aim(exercise(listOf(hard, set(1), set(2, weightKg = 80.0, reps = null, suggestion = lighter)), plans)))
        assertTrue(2 !in aim(exercise(listOf(hard, set(1), set(2, weightKg = 80.0, reps = null)), plans)))
    }

    @Test
    fun aRampAndASetAheadInRepsAreAimedFromTheirOwnStart() {
        fun start(load: Double, reps: Int) = history.copy(suggestedLoadKg = load, suggestedReps = reps)
        fun ramp(first: WorkoutSet) = exercise(listOf(first, set(1, 65.0, suggestion = start(65.0, 8)), set(2, 70.0, suggestion = start(70.0, 8))))
        assertTrue(aim(ramp(set(0, 60.0, done = true, suggestion = start(60.0, 8)))).isEmpty())
        val hard = aim(ramp(set(0, 60.0, reps = 6, rpe = 9.0, rir = "1", done = true, suggestion = start(60.0, 8))))
        assertTrue(hard.getValue(1).weightKg!! < 65.0)
        assertTrue(hard.getValue(2).weightKg!! < 70.0)
        assertTrue(hard.getValue(2).weightKg!! > hard.getValue(1).weightKg!!)

        val wide = List(2) { plan.copy(repMax = 12) }
        val ahead = set(1, 50.0, reps = 12, suggestion = start(50.0, 12))
        assertTrue(aim(exercise(listOf(set(0, 50.0, reps = 9, done = true, suggestion = start(50.0, 9)), ahead), wide)).isEmpty())
        val behind = aim(exercise(listOf(set(0, 50.0, reps = 8, done = true, suggestion = start(50.0, 9)), ahead), wide))
        assertAim(AimedInputs(50.0, 11, 8.0, "2"), behind[1])
    }

    @Test
    fun aFirstTimeMovementSteersFromItsFirstLoggedSet() {
        fun blank(i: Int) = set(i, weightKg = null, reps = null, rpe = null, rir = null, suggestion = null)
        val first = set(0, weightKg = 60.0, reps = 12, rpe = 9.0, rir = "1", done = true, suggestion = null)
        val aimed = aim(exercise(listOf(first, blank(1), blank(2))))
        assertAim(AimedInputs(60.0, 10, 8.0, "2"), aimed[1])
        assertAim(AimedInputs(60.0, 10, 8.0, "2"), aimed[2])
    }

    @Test
    fun aFirstTimeSetIsAimedAtItsOwnReserveAndReps() {
        fun blank(i: Int) = set(i, weightKg = null, reps = null, rpe = null, rir = null, suggestion = null)
        fun after(first: WorkoutSet, vararg plans: SetPrescription) =
            aim(exercise(listOf(first.copy(done = true, suggestion = null)) + (1 until plans.size).map(::blank), plans.toList()))
        fun reps(count: Int) = plan.copy(repMin = count, repMax = count)
        val heavy = SetPrescription(repMin = 4, repMax = 6, rir = "0")

        // Six to failure leaves five with one in reserve, not six.
        assertAim(AimedInputs(12.5, 5, 9.0, "1"), after(set(0, weightKg = 12.5, reps = 6, rpe = 10.0, rir = "0"), heavy, heavy.copy(rir = "1"))[1])
        // A reserve planned down keeps the reps: the sets before it take what it gives up.
        val taper = after(set(0, weightKg = 60.0, reps = 10, rpe = 7.0, rir = "3"), plan.copy(rir = "3"), plan, plan.copy(rir = "1"))
        assertAim(AimedInputs(60.0, 10, 8.0, "2"), taper[1])
        assertAim(AimedInputs(60.0, 10, 9.0, "1"), taper[2])
        assertAim(AimedInputs(52.5, 10, 8.0, "2"), after(set(0, weightKg = 60.0, reps = 5), reps(5), reps(10))[1])
        assertAim(AimedInputs(67.5, 5, 8.0, "2"), after(set(0, weightKg = 60.0, reps = 10), reps(10), reps(5))[1])
    }

    @Test
    fun weightedBodyweightIsAimedThroughTheFrozenBodyweight() {
        val added = history.copy(suggestedLoadKg = 20.0)
        val sets = listOf(set(0, weightKg = 20.0, reps = 6, rpe = 9.0, rir = "1", done = true, suggestion = added), set(1, weightKg = 20.0, suggestion = added))
        val aimed = aim(exercise(sets, loadModel = "full_bodyweight", name = "Weighted Pull-up"), referenceKg = 80.0)
        assertAim(AimedInputs(12.5, 8, 8.0, "2"), aimed[1])
    }

    @Test
    fun externalAssistedMachineChangesRepsOnlyNeverHelp() {
        val help = history.copy(suggestedLoadKg = 40.0, suggestedReps = 10)
        val machinePlan = SetPrescription(repMin = 8, repMax = 12, rir = "2")
        val sets = listOf(
            set(0, weightKg = 40.0, reps = 6, rpe = 9.0, rir = "1", done = true, suggestion = help),
            set(1, weightKg = 40.0, reps = 10, suggestion = help)
        )
        val aimed = aim(exercise(sets, prescription = listOf(machinePlan, machinePlan), loadModel = "external", name = "Assisted Dip Machine"), referenceKg = 80.0)
        assertEquals(40.0, aimed.getValue(1).weightKg!!, 0.0)
        assertTrue(aimed.getValue(1).reps!! < 10)
    }

    @Test
    fun aSetTheLifterAlreadyChangedKeepsTheirValues() {
        val aimed = aim(exercise(listOf(set(0, reps = 6, rpe = 9.0, rir = "1", done = true), set(1, weightKg = 95.0))))
        assertTrue(aimed.isEmpty())
    }

    @Test
    fun theSetPageStartsFromTheAimAndShowsTheSupersetPosition() {
        val bench = exercise(listOf(set(0, reps = 6, rpe = 9.0, rir = "1", done = true), set(1))).copy(sequenceGroup = "A1")
        val row = WorkoutExercise(id = "row", name = "Row", position = 1, sequenceGroup = "A2", prescription = listOf(plan), sets = listOf(set(5)))
        val model = activeSetModel(snapshot(session = WorkoutSession(exercises = listOf(bench, row)), activeExerciseId = "e"))
        assertEquals(92.5, model.startingLoad!!, 0.0)
        assertEquals(8, model.startingReps)
        assertEquals("2", model.startingRir)
        assertEquals("A1", model.superset)
    }

    @Test
    fun fallsBackToProgressionStepOnlyWhenLoadStepIsMissingAndHonorsExplicitZero() {
        val half = history.copy(suggestedLoadKg = 50.0)
        val sets = listOf(
            set(0, weightKg = 50.0, reps = 6, rpe = 9.0, rir = "1", done = true, suggestion = half),
            set(1, weightKg = 50.0, suggestion = half)
        )
        val missingStep = exercise(sets).copy(loadStepKg = null, progression = Progression(stepKg = 1.25))
        val aimed = aim(missingStep)
        // 46.25 kg is reachable only through progression.stepKg (1.25) when loadStepKg is null.
        assertEquals(46.25, aimed[1]!!.weightKg!!, 0.001)

        // Explicit loadStepKg = 0.0 means fixed load (progress by reps), so live aiming must not change weight.
        val zeroStep = exercise(sets).copy(loadStepKg = 0.0, progression = Progression(stepKg = 1.25))
        val fixedAimed = aim(zeroStep)
        assertEquals(50.0, fixedAimed[1]!!.weightKg!!, 0.001)

        // List-backed rules emit loadStepKg = 0.0; nearbyLoads must keep stepKg = 0.0 (matching web reach).
        val listed = exercise(sets).copy(loadStepKg = 0.0, availableLoadsKg = listOf(40.0, 45.0, 50.0, 55.0), progression = Progression(stepKg = 2.5))
        assertEquals(0.0, resolvedLoadStepKg(listed, "kg"), 0.0)
    }

    @Test
    fun readsRirWhenRpeIsNullAndHonorsHiddenRirOnSetPage() {
        val sets = listOf(set(0, reps = 6, rpe = null, rir = "1", done = true), set(1))
        val aimed = aim(exercise(sets))
        assertAim(AimedInputs(92.5, 8, 8.0, "2"), aimed[1])

        // When trackRir is false, live aiming reads logged effort as the target reserve (so 6 vs 8 reps = -2,
        // aiming 95 kg) and keeps startingRir null instead of leaking a hidden target.
        val unrated = listOf(
            set(0, reps = 6, rpe = 9.0, rir = "1", done = true),
            set(1, rpe = null, rir = null)
        )
        val hiddenModel = activeSetModel(snapshot(
            session = WorkoutSession(exercises = listOf(exercise(unrated))),
            activeExerciseId = "e",
            trackRir = false
        ))
        assertEquals(95.0, hiddenModel.startingLoad!!, 0.0)
        assertEquals(null, hiddenModel.startingRir)
    }

    @Test
    fun reachesPastEightStepsInsteadOfBouncingBackWithFivePlusRir() {
        val calfPlan = SetPrescription(repMin = 12, repMax = 12, rir = "2")
        val calfSuggestion = SetSuggestion(suggestedLoadKg = 155.0, suggestedReps = 12, sourceDate = "2026-12-15")
        val calf = WorkoutExercise(
            id = "calf",
            name = "Plate-Loaded Leg Press Calf Press",
            loadModel = "external",
            loadStepKg = 2.5,
            prescription = listOf(calfPlan, calfPlan, calfPlan),
            sets = listOf(
                WorkoutSet(id = "c0", position = 0, weightKg = 200.0, reps = 12, rpe = 8.0, rir = "2", done = true, suggestion = calfSuggestion),
                WorkoutSet(id = "c1", position = 1, weightKg = 155.0, reps = 12, rpe = 8.0, rir = "2", done = false, suggestion = calfSuggestion),
                WorkoutSet(id = "c2", position = 2, weightKg = 155.0, reps = 12, rpe = 8.0, rir = "2", done = false, suggestion = calfSuggestion)
            )
        )
        val aimed = aim(calf)
        assertAim(AimedInputs(195.0, 12, 8.0, "2"), aimed[1])
        assertAim(AimedInputs(195.0, 12, 8.0, "2"), aimed[2])
    }

    @Test
    fun externalAssistedMachineIgnoresLoggedSetAtDifferentHelpAndAdjustsAtSameHelp() {
        val assistedPlan = SetPrescription(repMin = 8, repMax = 12, rir = "2")
        val assistedHistory = SetSuggestion(suggestedLoadKg = 40.0, suggestedReps = 10, sourceSessionId = "s0", sourceDate = "2026-12-01")
        fun assisted(weightKg: Double, reps: Int) = exercise(
            sets = listOf(
                set(0, weightKg = weightKg, reps = reps, rpe = 8.0, rir = "2", done = true, suggestion = assistedHistory),
                set(1, weightKg = 40.0, reps = 10, rpe = 8.0, rir = "2", suggestion = assistedHistory),
                set(2, weightKg = 40.0, reps = 10, rpe = 8.0, rir = "2", suggestion = assistedHistory)
            ),
            prescription = List(3) { assistedPlan },
            loadModel = "external",
            name = "Assisted Dip Machine"
        )

        assertTrue(aim(assisted(20.0, 6)).isEmpty())
        assertTrue(aim(assisted(50.0, 15)).isEmpty())

        val sameHelp = aim(assisted(40.0, 6))
        assertAim(AimedInputs(40.0, 6, 8.0, "2"), sameHelp[1])
        assertAim(AimedInputs(40.0, 6, 8.0, "2"), sameHelp[2])
    }
}
