package com.workoutapp.wear.data

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class SyncGateTest {
    private val gate = SyncGate()

    @Test
    fun `a set is sent while a slow read waits, and the overtaken answer is read again`() = runBlocking {
        val slow = CompletableDeferred<Unit>()
        val reads = mutableListOf<String>()
        var stillCurrent = true
        val shown = async {
            gate.readAround(prepare = { true }, otherwise = { "kept" }, take = { it: String -> it }, read = { current ->
                if (reads.isEmpty()) { reads += "old"; slow.await(); stillCurrent = current() } else reads += "new"
                reads.last()
            })
        }
        yield()
        // Would wait for the slow read if it held the gate.
        withTimeout(2_000) { gate.withLock { gate.moved() } }
        slow.complete(Unit)
        assertEquals("new", shown.await())
        assertEquals(listOf("old", "new"), reads)
        assertFalse(stillCurrent)
    }

    @Test
    fun `a read overtaken again and again ends by keeping the gate`() = runBlocking {
        var reads = 0
        val shown = withTimeout(5_000) {
            gate.readAround(prepare = { true }, otherwise = { -1 }, take = { it: Int -> it }, read = {
                reads++
                // The third read holds the gate, so nothing can overtake it.
                if (reads < 3) gate.withLock { gate.moved() }
                reads
            })
        }
        assertEquals(3, shown)
    }

    @Test
    fun `nothing is read when the watch's own copy is what to show`() = runBlocking {
        assertEquals("kept", gate.readAround(prepare = { false }, read = { error("Unused") }, otherwise = { "kept" }, take = { it: String -> it }))
    }
}
