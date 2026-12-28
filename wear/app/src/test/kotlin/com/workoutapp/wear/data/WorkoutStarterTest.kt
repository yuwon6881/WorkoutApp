package com.workoutapp.wear.data

import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class WorkoutStarterTest {
    private var ids = 0
    private val paused = mutableListOf<Long>()
    private val starter = WorkoutStarter(pause = { paused += it }) { "attempt-${++ids}" }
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
        assertEquals(setOf("attempt-1"), asked.map { it.second }.toSet())
        // That one was answered, so the next press is a new start; so is another workout.
        start { open }
        assertEquals("attempt-2", asked.last().second)
    }

    @Test
    fun `a server that is still waking is asked again for the same start`() {
        val answers = ArrayDeque(listOf<Exception>(UnreachableException(503), ApiFailure(503, "Starting"), ApiFailure(429, "Busy")))
        assertEquals("s1", start { answers.removeFirstOrNull()?.let { failure -> throw failure }; open })
        assertEquals(List(4) { "upper" to "attempt-1" }, asked)
        assertEquals(WorkoutStarter.WAKING_MS.take(3), paused)
    }

    @Test
    fun `a server that never wakes ends in its own words, and the next press is still the same start`() {
        assertThrows(ApiFailure::class.java) { start { throw ApiFailure(503, "Busy") } }
        assertEquals(WorkoutStarter.WAKING_MS.size + 1, asked.size)
        assertThrows(ApiFailure::class.java) { start { throw ApiFailure(429, "Busy") } }
        start { open }
        assertEquals(setOf("attempt-1"), asked.map { it.second }.toSet())
    }

    @Test
    fun `an answer that never came is waited for once more, and no connection is said at once`() {
        assertThrows(SocketTimeoutException::class.java) { start { throw SocketTimeoutException("timeout") } }
        assertEquals(2, asked.size)
        assertThrows(UnknownHostException::class.java) { start { throw UnknownHostException("workout.example") } }
        assertEquals(3, asked.size)
        assertThrows(ApiFailure::class.java) { start { throw ApiFailure(401, "Pair this watch again.") } }
        assertEquals(4, asked.size)
    }

    @Test
    fun `an attempt belongs to one workout`() {
        assertThrows(IOException::class.java) { start { throw IOException("reset") } }
        start(NextWorkout("lower", "Lower")) { open }
        assertEquals(listOf("upper" to "attempt-1", "lower" to "attempt-2"), asked)
    }

    @Test
    fun `a start whose answer was lost is over once its workout is seen open`() {
        assertThrows(IOException::class.java) { start { throw IOException("reset") } }
        starter.heard(open)
        // The same day is next again later: asked as the old start, it would be refused as already finished.
        starter.heard(ActiveWorkoutResponse(next = upper))
        start { open }
        assertEquals(listOf("attempt-1", "attempt-2"), asked.map { it.second })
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
