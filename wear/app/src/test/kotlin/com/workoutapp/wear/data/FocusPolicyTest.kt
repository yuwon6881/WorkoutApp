package com.workoutapp.wear.data

import com.workoutapp.wear.ui.FakeWorkouts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FocusPolicyTest {
    @Test
    fun `newer timestamp wins and older or missing timestamp does not overwrite`() {
        assertTrue(FocusPolicy.isNewerFocus("2026-12-19T06:00:05.000Z", null))
        assertTrue(FocusPolicy.isNewerFocus("2026-12-19T06:00:05.000Z", "2026-12-19T06:00:04.000Z"))
        assertFalse(FocusPolicy.isNewerFocus("2026-12-19T06:00:04.000Z", "2026-12-19T06:00:05.000Z"))
        assertFalse(FocusPolicy.isNewerFocus("2026-12-19T06:00:05.000Z", "2026-12-19T06:00:05.000Z"))
        assertFalse(FocusPolicy.isNewerFocus(null, "2026-12-19T06:00:05.000Z"))
    }

    @Test
    fun `adoption chooses remote focus when phone is newer and flags local push when watch is newer`() {
        val session = FakeWorkouts.session
        val benchId = session.exercises[0].id
        val rowId = session.exercises[1].id

        val localOlder = FakeWorkouts.snapshot().copy(
            activeExerciseId = benchId,
            activeExerciseUpdatedAt = "2026-12-19T06:00:01.000Z"
        )
        val remoteNewer = session.copy(
            activeExerciseId = rowId,
            activeExerciseUpdatedAt = "2026-12-19T06:00:05.000Z"
        )
        val adoptedRemote = FocusPolicy.resolveAdoptedFocus(localOlder, remoteNewer, remoteNewer) { benchId }
        assertEquals(rowId, adoptedRemote.exerciseId)
        assertEquals("2026-12-19T06:00:05.000Z", adoptedRemote.updatedAt)
        assertFalse(adoptedRemote.pushLocalToServer)

        val localNewer = FakeWorkouts.snapshot().copy(
            activeExerciseId = rowId,
            activeExerciseUpdatedAt = "2026-12-19T06:00:09.000Z"
        )
        val remoteOlder = session.copy(
            activeExerciseId = benchId,
            activeExerciseUpdatedAt = "2026-12-19T06:00:05.000Z"
        )
        val keptLocal = FocusPolicy.resolveAdoptedFocus(localNewer, remoteOlder, remoteOlder) { benchId }
        assertEquals(rowId, keptLocal.exerciseId)
        assertEquals("2026-12-19T06:00:09.000Z", keptLocal.updatedAt)
        assertTrue(keptLocal.pushLocalToServer)
    }

    @Test
    fun `the server answer to a sent focus settles it, so the live check does not send it again`() {
        val session = FakeWorkouts.session
        val benchId = session.exercises[0].id
        val rowId = session.exercises[1].id
        val sent = FakeWorkouts.snapshot().copy(activeExerciseId = rowId, activeExerciseUpdatedAt = "2026-12-19T06:00:09.000Z")
        // The server moved a stamp ahead of its clock back to its own now.
        val clamped = WorkoutFocusResponse(rowId, "2026-12-19T06:00:07.000Z")
        val settled = FocusPolicy.settleSent(sent, session.id, rowId, "2026-12-19T06:00:09.000Z", clamped)!!
        assertEquals("2026-12-19T06:00:07.000Z", settled.activeExerciseUpdatedAt)
        assertFalse("No longer ahead of the server", FocusPolicy.isNewerFocus(settled.activeExerciseUpdatedAt, clamped.activeExerciseUpdatedAt))
        assertNull("Settled answers change nothing", FocusPolicy.settleSent(settled, session.id, rowId, "2026-12-19T06:00:07.000Z", clamped))

        // A focus chosen since sending gives way only to a newer one.
        val movedOn = sent.copy(activeExerciseId = benchId, activeExerciseUpdatedAt = "2026-12-19T06:00:10.000Z")
        assertNull(FocusPolicy.settleSent(movedOn, session.id, rowId, "2026-12-19T06:00:09.000Z", clamped))
        assertNull("Another workout is left alone", FocusPolicy.settleSent(sent, "other", rowId, "2026-12-19T06:00:09.000Z", clamped))
    }

    private val early = "2026-12-19T06:00:01.000Z"
    private val late = "2026-12-19T06:00:05.000Z"
    private fun WorkoutSession.finished(id: String) =
        copy(exercises = exercises.map { row -> if (row.id != id) row else row.copy(sets = row.sets.map { it.copy(done = true) }) })
    private fun on(session: WorkoutSession, id: String, at: String) =
        FakeWorkouts.snapshot(session = session, activeExerciseId = id).copy(activeExerciseUpdatedAt = at)

    @Test
    fun `a phone that stays on a finished exercise does not hold the watch there`() {
        val finished = FakeWorkouts.session.finished("bench")
        val phone = finished.copy(activeExerciseId = "bench", activeExerciseUpdatedAt = late)

        // Whether the set or the phone's choice of exercise arrives first.
        for (before in listOf(on(FakeWorkouts.session, "bench", early), on(finished, "incline", early))) {
            val adopted = FocusPolicy.resolveAdoptedFocus(before, phone, phone) { "bench" }
            assertEquals("incline", adopted.exerciseId)
            assertEquals("The phone's own time, so nothing is sent back", late, adopted.updatedAt)
            assertFalse(adopted.pushLocalToServer)
        }
        val settled = FocusPolicy.settleSent(on(finished, "incline", early), finished.id, "incline", early, WorkoutFocusResponse("bench", late))!!
        assertEquals("incline", settled.activeExerciseId)
        assertEquals(late, settled.activeExerciseUpdatedAt)
    }

    @Test
    fun `an exercise whose last open set went elsewhere is left, a finished one opened here is not`() {
        val finished = FakeWorkouts.session.finished("bench").copy(activeExerciseId = "bench", activeExerciseUpdatedAt = early)
        // The watch's own choice is the newer one, and the set was logged from the phone's notification.
        val left = FocusPolicy.resolveAdoptedFocus(on(FakeWorkouts.session, "bench", late), finished, finished) { "bench" }
        assertEquals("incline", left.exerciseId)

        val lookingBack = FocusPolicy.resolveAdoptedFocus(on(finished, "bench", early), finished, finished) { "incline" }
        assertEquals("bench", lookingBack.exerciseId)
        assertEquals("bench", FocusPolicy.showing(on(finished, "bench", early), finished).activeExerciseId)
    }
}
