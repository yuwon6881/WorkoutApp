package com.workoutapp.wear.data

import com.workoutapp.wear.ui.FakeWorkouts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
}
