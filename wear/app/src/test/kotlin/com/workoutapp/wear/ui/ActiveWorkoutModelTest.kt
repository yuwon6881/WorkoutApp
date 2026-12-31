package com.workoutapp.wear.ui

import com.workoutapp.wear.data.RestPolicy
import com.workoutapp.wear.data.SetPrescription
import com.workoutapp.wear.data.SetSuggestion
import com.workoutapp.wear.data.WorkoutExercise
import com.workoutapp.wear.data.WorkoutRepository
import com.workoutapp.wear.data.WorkoutSession
import com.workoutapp.wear.data.WorkoutSet
import com.workoutapp.wear.ui.FakeWorkouts.snapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ActiveWorkoutModelTest {
    @Test
    fun independentLoadsQualifyBothTheTileAndEditorUnit() {
        val original = snapshot()
        val perSide = original.copy(session = original.session.copy(exercises = original.session.exercises.map {
            it.copy(weightBasis = "per_side")
        }))
        val model = activeSetModel(perSide)
        assertEquals("Load/side", model.loadLabel)
        assertEquals("kg/side", loadUnitCaption(model, "kg"))
        assertEquals("lb/side · not recorded", loadCaption(model, null, "lb"))
        assertEquals("kg/side", loadCaption(model, 20.0, "kg"))
    }

    @Test
    fun currentSetStartsFromTheServerSuggestionAndTarget() {
        val model = activeSetModel(snapshot())
        assertEquals("bench", model.exercise.id)
        // Working sets are numbered separately from warm-ups, matching web/phone setNumberLabel.
        assertEquals(2, model.setNumber)
        assertEquals(4, model.setCount)
        assertEquals("6–8", model.targetReps)
        assertEquals("2", model.targetRir)
        assertEquals(6, model.startingReps)
        assertEquals(82.5, model.startingLoad!!, 0.0)
        assertEquals(82.5, model.suggestedLoad!!, 0.0)
        assertNull(model.startingRir)
        assertTrue(model.loadEditable)
    }

    @Test
    fun repsNobodyStatedAreAskedForInsteadOfMadeUp() {
        fun model(plan: SetPrescription?, set: WorkoutSet = WorkoutSet(id = "s1")) = activeSetModel(snapshot(
            session = WorkoutSession(exercises = listOf(WorkoutExercise(id = "dip", name = "Dip", prescription = listOfNotNull(plan), sets = listOf(set)))),
            activeExerciseId = "dip"
        ))
        val open = model(SetPrescription(repMin = 1, repMax = 1, repsText = "AMRAP"))
        assertNull(open.startingReps)
        assertEquals("AMRAP", open.targetReps)
        assertEquals(SetAction.EnterReps, setAction(open, paused = false, allLogged = false))
        assertNull("A set added without a plan", model(null).startingReps)
        assertNull("A plan that gives no reps", model(SetPrescription(repMin = 0, repMax = 0)).startingReps)
        assertEquals("Reps typed on the phone", 12, model(SetPrescription(repsText = "AMRAP"), WorkoutSet(id = "s1", reps = 12)).startingReps)
        assertEquals("A printed number is a target", 8, model(SetPrescription(repMin = 8, repMax = 8, repsText = "8+ AMRAP")).startingReps)
    }

    @Test
    fun undoNamesTheLoadAsItWasEntered() {
        fun undo(exercise: WorkoutExercise) = undoableSet(snapshot(
            session = WorkoutSession(exercises = listOf(exercise)), activeExerciseId = exercise.id
        ).copy(lastLoggedSetId = "s1"))?.summary
        val warmup = WorkoutSet(id = "s1", weightKg = 20.0, reps = 8, done = true, warmup = true, resistanceMode = "bodyweight")
        assertEquals("8 reps · 20 kg/side", undo(WorkoutExercise(id = "press", name = "Chest Press", weightBasis = "per_side", sets = listOf(warmup))))
        assertEquals("8 reps · −20 kg", undo(WorkoutExercise(id = "dip", name = "Assisted Dip", loadModel = "full_bodyweight", sets = listOf(warmup))))
    }

    @Test
    fun externalWarmupWithServerBodyweightMarkerStaysEditable() {
        val warmupExercise = WorkoutExercise(
            id = "squat",
            name = "Barbell Back Squat",
            loadModel = "external",
            prescription = listOf(SetPrescription(repMin = 5, repMax = 5, warmup = true)),
            sets = listOf(WorkoutSet(id = "w1", position = 0, weightKg = 60.0, warmup = true, resistanceMode = "bodyweight"))
        )
        val model = activeSetModel(snapshot(session = WorkoutSession(exercises = listOf(warmupExercise)), activeExerciseId = "squat"))
        assertTrue(model.warmup)
        assertTrue(model.loadEditable)
        assertEquals("external", model.resistanceMode)
        assertEquals(60.0, model.startingLoad!!, 0.0)
    }

    @Test
    fun assistedMachineAndFullBodyweightModesFollowExerciseLoadModel() {
        val assistedMachine = WorkoutExercise(
            id = "assist",
            name = "Assisted Pull-Up Machine",
            loadModel = "external",
            prescription = listOf(SetPrescription(repMin = 8, repMax = 10)),
            sets = listOf(WorkoutSet(id = "a1", position = 0, weightKg = 25.0, resistanceMode = "external"))
        )
        val assistedModel = activeSetModel(snapshot(session = WorkoutSession(exercises = listOf(assistedMachine)), activeExerciseId = "assist"))
        assertTrue(assistedModel.loadEditable)
        assertEquals("assistance", assistedModel.resistanceMode)
        assertEquals("Assistance", assistedModel.loadLabel)

        val plainPullup = WorkoutExercise(
            id = "pu",
            name = "Pull-Up",
            loadModel = "full_bodyweight",
            prescription = listOf(SetPrescription(repMin = 6, repMax = 8, warmup = true)),
            sets = listOf(WorkoutSet(id = "p1", position = 0, warmup = true, resistanceMode = "bodyweight"))
        )
        val pullupModel = activeSetModel(snapshot(session = WorkoutSession(exercises = listOf(plainPullup)), activeExerciseId = "pu"))
        assertFalse(pullupModel.loadEditable)
        assertEquals("bodyweight", pullupModel.resistanceMode)
    }

    @Test
    fun emptyLoadCarriesForwardFromPreviousLoggedWorkingSetAndHonorsSuggestedRepsAndRpe() {
        val row = WorkoutExercise(
            id = "curl",
            name = "Dumbbell Curl",
            loadModel = "external",
            loadStepKg = null,
            prescription = listOf(
                SetPrescription(repMin = 8, repMax = 12),
                SetPrescription(repMin = 8, repMax = 12, notes = "Pause set", loadText = null)
            ),
            sets = listOf(
                WorkoutSet(id = "c1", position = 0, weightKg = 14.0, reps = 10, done = true),
                WorkoutSet(id = "c2", position = 1, weightKg = null, reps = null, rpe = 8.0,
                    suggestion = SetSuggestion(suggestedReps = 11))
            )
        )
        val pauseRow = activeSetModel(snapshot(session = WorkoutSession(exercises = listOf(row)), activeExerciseId = "curl"))
        // Different set kind (pause vs straight) does not blindly copy straight-set load.
        assertNull(pauseRow.startingLoad)
        assertEquals("Pause", pauseRow.technique)
        assertEquals(11, pauseRow.startingReps)
        assertEquals("2", pauseRow.startingRir)
        assertEquals(2.5, pauseRow.loadStep, 0.0001)

        val straightRow = row.copy(prescription = listOf(SetPrescription(8, 12), SetPrescription(8, 12)))
        val carried = activeSetModel(snapshot(session = WorkoutSession(exercises = listOf(straightRow)), activeExerciseId = "curl"))
        assertEquals(14.0, carried.startingLoad!!, 0.0)
        assertEquals(14.0, carried.carriedLoad!!, 0.0)
        assertEquals("kg · last set", loadCaption(carried, 14.0, "kg"))
    }

    @Test
    fun loadTileSignsAddedAndAssistedLoadsUnderThePlainUnit() {
        val weighted = activeSetModel(snapshot(activeExerciseId = "pullups"))
        val assisted = activeSetModel(snapshot(activeExerciseId = "assisted-dips"))
        val external = activeSetModel(snapshot())
        assertEquals("+15", loadTileValue(weighted, 15.0))
        assertEquals("−20", loadTileValue(assisted, 20.0))
        assertEquals("0", loadTileValue(assisted, 0.0))
        assertEquals("82.5", loadTileValue(external, 82.5))
        assertEquals("—", loadTileValue(weighted, null))
        assertEquals("kg", loadTileCaption(weighted, "kg"))
        assertEquals("lb", loadTileCaption(assisted, "lb"))
    }

    @Test
    fun carriedLoadSkipsPrescribedWarmupsAndPercentageSets() {
        // The submit path shares this helper with the set page, so both must ignore a warm-up the plan
        // (not the set row) marks, and never carry a load onto a %1RM set whose weight is prescribed.
        val row = WorkoutExercise(
            id = "squat",
            name = "Back Squat",
            prescription = listOf(
                SetPrescription(repMin = 5, repMax = 5, warmup = true),
                SetPrescription(repMin = 5, repMax = 5),
                SetPrescription(repMin = 5, repMax = 5, loadText = "75%")
            ),
            sets = listOf(
                WorkoutSet(id = "w1", position = 0, weightKg = 60.0, reps = 5, done = true),
                WorkoutSet(id = "s1", position = 1, weightKg = null),
                WorkoutSet(id = "s2", position = 2, weightKg = null)
            )
        )
        assertNull(carriedLoadKg(row, 1))
        val afterWorking = row.copy(sets = row.sets.mapIndexed { index, set ->
            if (index == 1) set.copy(weightKg = 100.0, reps = 5, done = true) else set
        })
        assertNull(carriedLoadKg(afterWorking, 2))
        val straightThird = afterWorking.copy(prescription = afterWorking.prescription.take(2) + SetPrescription(repMin = 5, repMax = 5))
        assertEquals(100.0, carriedLoadKg(straightThird, 2)!!, 0.0)
        assertNull(carriedLoadKg(straightThird, 0))
        assertNull(carriedLoadKg(straightThird, 9))

        val relativePercentNote = afterWorking.copy(prescription = afterWorking.prescription.take(2) + SetPrescription(repMin = 5, repMax = 5, notes = "Percentage of top set"))
        assertNull(carriedLoadKg(relativePercentNote, 2))
    }

    @Test
    fun rpeFiveOrLowerMapsToFivePlusRirAndOrphanSupersetHasNoLabel() {
        val easy = WorkoutExercise(
            id = "easy",
            name = "Row",
            sequenceGroup = "A1",
            prescription = listOf(SetPrescription(repMin = 10, repMax = 12)),
            sets = listOf(WorkoutSet(id = "e1", position = 0, weightKg = 50.0, reps = 10, rpe = 5.0, rir = null))
        )
        val model = activeSetModel(snapshot(session = WorkoutSession(exercises = listOf(easy)), activeExerciseId = "easy"))
        assertEquals("5+", model.startingRir)
        assertNull(model.superset)
        val partner = WorkoutExercise(id = "p2", name = "Press", sequenceGroup = "A2")
        val missing = WorkoutExercise(id = "not-in-session", name = "Ghost", sequenceGroup = "A1")
        assertNull(RestPolicy.supersetLabel(WorkoutSession(exercises = listOf(easy, partner)), missing))
    }

    @Test
    fun percentageLoadTextSurfacesInLoadCaption() {
        val row = WorkoutExercise(
            id = "deadlift",
            name = "Deadlift",
            prescription = listOf(SetPrescription(repMin = 5, repMax = 5, loadText = "80%")),
            sets = listOf(WorkoutSet(id = "d1", position = 0, weightKg = 140.0))
        )
        val model = activeSetModel(snapshot(session = WorkoutSession(exercises = listOf(row)), activeExerciseId = "deadlift"))
        assertEquals("80% 1RM", model.percentLoad)
        assertEquals("kg · 80% 1RM", loadCaption(model, 140.0, "kg"))
    }

    @Test
    fun unknownLoadIsNeverPresentedAsZero() {
        val model = activeSetModel(snapshot(activeExerciseId = "lateral"))
        assertNull(model.startingLoad)
        assertNull(model.suggestedLoad)
        assertEquals("kg · not recorded", loadCaption(model, null, "kg"))
    }

    @Test
    fun poundsAreADisplayConversionOfCanonicalKilograms() {
        val model = activeSetModel(snapshot(unit = "lb"))
        assertEquals(82.5 * WorkoutRepository.LB_PER_KG, model.startingLoad!!, 1e-9)
        // A server-resolved rule is authoritative, even when it is not the pound default.
        assertEquals(2.5 * WorkoutRepository.LB_PER_KG, model.loadStep, 0.0001)
    }

    @Test
    fun anUnresolvedPoundStepUsesThePoundDefault() {
        val model = activeSetModel(snapshot(unit = "lb", activeExerciseId = "incline"))
        // Without a server-resolved step, a pound display steps by the 5 lb default, not 2.5 kg.
        assertEquals(5.0, model.loadStep, 0.0001)
    }

    @Test
    fun bodyweightSetsPassTheirStoredLoadThroughUntouched() {
        val model = activeSetModel(snapshot(activeExerciseId = "dips"))
        assertFalse(model.loadEditable)
        assertEquals("bodyweight", model.resistanceMode)
        assertNull(passthroughLoad(model.set, "kg"))
        val weighted = model.set!!.copy(weightKg = 10.0)
        assertEquals(22.05, passthroughLoad(weighted, "lb")!!, 0.01)
    }

    @Test
    fun warmupSetsAreFlaggedSoRirIsNotRequested() {
        val model = activeSetModel(snapshot(session = FakeWorkouts.warmupFirst))
        assertTrue(model.warmup)
        assertEquals("Next · warm-up", nextUp(snapshot(session = FakeWorkouts.warmupFirst))!!.detail)
    }

    @Test
    fun nextUpPreviewsTheSetThePageWillShowAfterRest() {
        val next = nextUp(snapshot())!!
        assertEquals("Barbell Bench Press", next.exerciseName)
        assertEquals("Next · set 2 of 4", next.detail)
        assertNull(nextUp(snapshot(session = FakeWorkouts.allDone)))
        assertEquals(false, next.changesExercise)
    }

    @Test
    fun theRestNamesTheNextExerciseAlsoWhileAFinishedOneIsOpen() {
        val next = nextUp(snapshot(session = FakeWorkouts.midway, activeExerciseId = "bench"))!!
        assertEquals("Incline Dumbbell Press", next.exerciseName)
        assertTrue(next.changesExercise)
        assertTrue("A first set", nextUp(snapshot(activeExerciseId = "dips"))!!.changesExercise)
    }

    @Test
    fun progressCountsWorkingSetsOnly() {
        val progress = workoutProgress(FakeWorkouts.session)
        assertEquals(1, progress.doneSets)
        assertEquals(13, progress.plannedSets)
        assertEquals(1f / 13, progress.fraction, 0.0001f)
        assertEquals(WorkoutProgress(1, 4), exerciseProgress(FakeWorkouts.bench))
    }

    @Test
    fun edgeActionFollowsPauseThenSetThenCompletion() {
        val model = activeSetModel(snapshot())
        assertEquals(SetAction.Resume, setAction(model, paused = true, allLogged = false))
        assertEquals(SetAction.Log, setAction(model, paused = false, allLogged = false))
        val done = activeSetModel(snapshot(session = FakeWorkouts.allDone))
        assertEquals(SetAction.Finish, setAction(done, paused = false, allLogged = allSetsLogged(FakeWorkouts.allDone)))
        assertEquals(SetAction.NextExercise, setAction(done, paused = false, allLogged = false))
    }

    @Test
    fun anEmptyWorkoutWaitsForThePhoneInsteadOfOfferingFinish() {
        val empty = snapshot(session = WorkoutSession(exercises = emptyList()), activeExerciseId = null)
        val model = activeSetModel(empty)
        assertNull(model.set)
        assertTrue(model.awaitingExercises)
        assertEquals("No exercises yet", model.exercise.name)
        assertEquals(SetAction.AwaitExercises, setAction(model, paused = false, allLogged = allSetsLogged(empty.session)))
        assertEquals(SetAction.Resume, setAction(model, paused = true, allLogged = true))
        assertFalse(WorkoutRepository.hasLoggedWorkingSet(empty.session))
        assertEquals(listOf("No exercises yet", "Add exercises on your phone"), ambientLines(empty, 0L) { "" })

        val added = WorkoutSession(exercises = listOf(WorkoutExercise(id = "row", name = "Row", sets = listOf(WorkoutSet(id = "row-1")))))
        val withSet = activeSetModel(snapshot(session = added, activeExerciseId = "row"))
        assertFalse(withSet.awaitingExercises)
        assertEquals(SetAction.EnterReps, setAction(withSet, paused = false, allLogged = false))
    }

    @Test
    fun finishNeedsALoggedWorkingSetButNotACompletedWorkout() {
        // Partly logged: the unfinished sets are left out, so finishing is allowed.
        assertTrue(WorkoutRepository.hasLoggedWorkingSet(FakeWorkouts.session))
        assertFalse(allSetsLogged(FakeWorkouts.session))

        // Only a warm-up is logged, which records no training, so finishing stays unavailable.
        val warmupOnly = FakeWorkouts.session.copy(
            exercises = FakeWorkouts.session.exercises.map { exercise ->
                exercise.copy(sets = exercise.sets.map { it.copy(done = it.warmup) })
            }
        )
        assertFalse(WorkoutRepository.hasLoggedWorkingSet(warmupOnly))
        assertTrue(warmupOnly.exercises.any { exercise -> exercise.sets.any { it.done } })
    }

    @Test
    fun nextIncompleteExerciseWrapsAroundTheSession() {
        assertEquals("incline", nextIncompleteExercise(FakeWorkouts.session, "bench")!!.id)
        assertEquals("bench", nextIncompleteExercise(FakeWorkouts.session, "dips")!!.id)
        assertNull(nextIncompleteExercise(FakeWorkouts.allDone, "bench"))
    }

    @Test
    fun syncStatusSeparatesSavedHereFromConfirmed() {
        assertEquals(SyncTone.Synced, syncStatus(0, pairingRequired = false, syncing = false).tone)
        assertEquals(SyncTone.Pending, syncStatus(2, pairingRequired = false, syncing = false).tone)
        assertEquals("2 to sync", syncStatus(2, pairingRequired = false, syncing = false).label)
        assertEquals(SyncTone.Syncing, syncStatus(2, pairingRequired = false, syncing = true).tone)
        assertEquals("Offline", syncStatus(0, pairingRequired = false, syncing = false, offline = true).label)
        // One line for both: an outage is not a warning, and the queue behind it empties by itself.
        val offline = syncStatus(2, pairingRequired = false, syncing = true, offline = true)
        assertEquals(SyncTone.Offline, offline.tone)
        assertEquals("Offline · 2 to sync", offline.label)
        val reconnect = syncStatus(1, pairingRequired = true, syncing = true)
        assertEquals(SyncTone.Attention, reconnect.tone)
        assertEquals("1 change saved on this watch", reconnect.detail)
    }

    @Test
    fun badgeTargetStepsDownToTheRepRangeForANarrowRow() {
        val model = activeSetModel(snapshot())
        val full = targetLine(model)!!
        assertEquals(listOf(full, model.targetReps), targetLineForms(model))
        assertEquals("${model.targetReps} · ${model.targetRir} RIR", full)
    }

    @Test
    fun finishConfirmationDisclosesLoggedSetsAndSync() {
        assertEquals(
            "1 of 13 sets logged.\nThe rest are skipped.",
            finishConfirmationMessage(1, 13)
        )
        // Nothing is left out, so there is no consequence to state.
        assertEquals("All 13 sets logged.", finishConfirmationMessage(13, 13))
    }

    @Test
    fun weightedAndAssistedLoadListsAlwaysIncludeBodyweightZero() {
        val weighted = WorkoutExercise(
            id = "dip",
            name = "Weighted Dip",
            loadModel = "full_bodyweight",
            availableLoadsKg = listOf(5.0, 10.0, 15.0),
            sets = listOf(WorkoutSet(id = "s1", position = 0, reps = 8, weightKg = 5.0))
        )
        val assisted = WorkoutExercise(
            id = "pullup",
            name = "Assisted Pull-up",
            loadModel = "full_bodyweight",
            availableLoadsKg = listOf(10.0, 20.0),
            sets = listOf(WorkoutSet(id = "s1", position = 0, reps = 8, weightKg = 10.0))
        )
        val external = WorkoutExercise(
            id = "curl",
            name = "Dumbbell Curl",
            loadModel = "external_load",
            availableLoadsKg = listOf(10.0, 12.5),
            sets = listOf(WorkoutSet(id = "s1", position = 0, reps = 10, weightKg = 10.0))
        )
        val weightedModel = activeSetModel(snapshot().copy(
            session = WorkoutSession(id = "w1", name = "Upper", exercises = listOf(weighted)),
            activeExerciseId = "dip"
        ))
        val assistedModel = activeSetModel(snapshot().copy(
            session = WorkoutSession(id = "w1", name = "Upper", exercises = listOf(assisted)),
            activeExerciseId = "pullup"
        ))
        val externalModel = activeSetModel(snapshot().copy(
            session = WorkoutSession(id = "w1", name = "Upper", exercises = listOf(external)),
            activeExerciseId = "curl"
        ))
        assertEquals(listOf(0.0, 5.0, 10.0, 15.0), weightedModel.availableLoads)
        assertEquals(listOf(0.0, 10.0, 20.0), assistedModel.availableLoads)
        assertEquals(listOf(10.0, 12.5), externalModel.availableLoads)
    }

    @Test
    fun lookingAtASuggestionWithoutChangingItIsNotATypedValue() {
        val model = activeSetModel(snapshot())
        val draft = SetDraft(model.startingReps, model.startingLoad, model.startingRir, model.startingSeconds)
        assertEquals(false, draft.differsFrom(model))
        draft.reps = requireNotNull(draft.reps) + 1
        assertEquals(true, draft.differsFrom(model))
        draft.reps = model.startingReps
        draft.load = (draft.load ?: 0.0) + 2.5
        assertEquals(true, draft.differsFrom(model))
    }

    @Test
    fun warmupShowsUpcomingWorkingLoadAndRestPreviewIncludesNextWeight() {
        val warmupExercise = WorkoutExercise(
            id = "bench",
            name = "Barbell Bench Press",
            prescription = listOf(
                SetPrescription(repMin = 8, repMax = 8, warmup = true),
                SetPrescription(repMin = 6, repMax = 8, rir = "2")
            ),
            sets = listOf(
                WorkoutSet(id = "w1", position = 0, weightKg = 40.0, warmup = true, resistanceMode = "bodyweight"),
                WorkoutSet(id = "s1", position = 1, suggestion = SetSuggestion(suggestedLoadKg = 82.5, suggestedReps = 8))
            )
        )
        val warmupSnap = snapshot(session = WorkoutSession(exercises = listOf(warmupExercise)), activeExerciseId = "bench")
        val warmupModel = activeSetModel(warmupSnap)
        assertTrue(warmupModel.warmup)
        assertEquals(82.5, warmupModel.upcomingWorkingLoad!!, 0.0)
        assertEquals(SetContext("Working", listOf("82.5 kg")), setContext(warmupModel, "kg"))
        assertTrue(loadCaption(warmupModel, 40.0, "kg").contains("working 82.5 kg"))

        val warmupNext = nextUp(warmupSnap)!!
        assertEquals("40 kg", warmupNext.loadDetail)
        assertEquals("82.5 kg", warmupNext.workingLoadDetail)

        val workingNext = nextUp(snapshot())!!
        assertEquals("82.5 kg", workingNext.loadDetail)
        assertTrue(workingNext.detailForms(compact = false).first().contains("82.5 kg"))
        assertTrue(workingNext.detailForms(compact = true).first().contains("82.5 kg"))
    }

    @Test
    fun workingSetSurfacesPastWeight() {
        val row = WorkoutExercise(
            id = "row",
            name = "Cable Row",
            prescription = listOf(SetPrescription(repMin = 8, repMax = 10, rir = "2")),
            sets = listOf(WorkoutSet(
                id = "r1", position = 0, weightKg = 28.5, reps = 10,
                suggestion = SetSuggestion(
                    suggestedLoadKg = 28.5, suggestedReps = 10,
                    previousLoadKg = 27.5, previousReps = 10, previousRir = "2"
                )
            ))
        )
        val model = activeSetModel(snapshot(session = WorkoutSession(exercises = listOf(row)), activeExerciseId = "row"))
        assertEquals("27.5 kg × 10 · 2 RIR", model.previousSummary)
        assertEquals("27.5 kg × 10", model.previousCompact)
        assertEquals(SetContext("Last", listOf("27.5 kg × 10 · 2 RIR", "27.5 kg × 10", "27.5 × 10")), setContext(model, "kg"))
        assertTrue(loadCaption(model, 28.5, "kg").contains("last 27.5 kg × 10"))
    }

    @Test
    fun figuresFromAnotherGymAreNotCalledLast() {
        val model = activeSetModel(snapshot(activeExerciseId = "other-gym"))
        assertEquals(97.5, model.startingLoad!!, 0.0)
        assertEquals(SetContext("Other gym", listOf("110 kg × 10 · 2 RIR", "110 kg × 10", "110 × 10")), setContext(model, "kg"))
        assertEquals("kg · other gym 110 kg × 10", loadCaption(model, 100.0, "kg"))

        val perSide = activeSetModel(snapshot(activeExerciseId = "other-gym-per-side"))
        assertEquals(
            SetContext("Other gym", listOf("102.25 kg/side × 12 · 2 RIR", "102.25 kg/side × 12", "102.25 × 12")), setContext(perSide, "kg")
        )
    }
}
