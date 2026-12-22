package com.workoutapp.wear.data

import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class WorkoutStarterTest {
    private var ids = 0
    private val starter = WorkoutStarter { "attempt-${++ids}" }
    private val upper = NextWorkout("upper", "Upper", 1, 6)
    private val open = ActiveWorkoutResponse(session = WorkoutSession(id = "s1", name = "Upper"))
    private val asked = mutableListOf<Pair<String, String>>()

    private fun start(workout: NextWorkout = upper, open: String? = null, answer: () -> ActiveWorkoutResponse) = runBlocking {
        starter.start(workout, ask = { id, mutation -> asked += id to mutation; answer() }, take = { it.session?.id }, read = { open })
    }

    @Test
    fun `the idle screen knows what is next, that nothing is, or that it has not been read`() {
        assertNull(starter.upNext.value)
        starter.heard(ActiveWorkoutResponse(next = upper))
        assertEquals(UpNext(upper), starter.upNext.value)
        starter.heard(ActiveWorkoutResponse())
        assertEquals(UpNext(null), starter.upNext.value)
        // While a workout is open the last answer about what follows it is out of date.
        starter.heard(open)
        assertNull(starter.upNext.value)
    }

    @Test
    fun `a started workout is shown straight from the answer`() {
        assertEquals("s1", start { open })
        assertEquals(listOf("upper" to "attempt-1"), asked)
    }

    @Test
    fun `pressing again after a lost answer asks for the same start`() {
        assertThrows(IOException::class.java) { start { throw IOException("reset") } }
        assertThrows(ApiFailure::class.java) { start { throw ApiFailure(503, "Busy") } }
        start { open }
        assertEquals(listOf("attempt-1", "attempt-1", "attempt-1"), asked.map { it.second })
        // That one was answered, so the next press is a new start; so is another workout.
        start { open }
        assertEquals("attempt-2", asked.last().second)
    }

    @Test
    fun `an attempt belongs to one workout`() {
        assertThrows(IOException::class.java) { start { throw IOException("reset") } }
        start(NextWorkout("lower", "Lower")) { open }
        assertEquals(listOf("upper" to "attempt-1", "lower" to "attempt-2"), asked)
    }

    @Test
    fun `a workout already open elsewhere is joined`() {
        assertEquals("other", start(open = "other") { throw ApiFailure(409, "Finish or discard your current workout before starting another.") })
    }

    @Test
    fun `a workout that is no longer next says so once what is next has been read`() {
        val refused = assertThrows(ApiFailure::class.java) { start { throw ApiFailure(409, "Your next workout changed. Check it and start again.") } }
        assertEquals("Your next workout changed. Check it and start again.", refused.message)
        assertThrows(ApiFailure::class.java) { start { throw ApiFailure(404, "Gone") } }
        assertEquals(listOf("attempt-1", "attempt-2"), asked.map { it.second })
    }
}
