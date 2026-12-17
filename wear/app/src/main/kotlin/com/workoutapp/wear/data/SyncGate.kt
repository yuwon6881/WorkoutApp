package com.workoutapp.wear.data

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * One turn at a time for replay, adoption and conflict resolution, which read the queue head, wait on the
 * network and write back: the activity, the workout service and the sync worker never interleave them.
 * Never taken twice by one caller.
 */
internal class SyncGate {
    private val mutex = Mutex()
    /** Moves with everything done behind the gate, so a read made outside it can tell when it is out of date. */
    @Volatile private var turns = 0

    suspend fun <T> withLock(action: suspend () -> T): T = mutex.withLock { action() }

    /** Call behind the gate when the workout, or who it belongs to, is about to change. */
    fun moved() { turns++ }

    /**
     * [prepare]s behind the gate, [read]s outside it and [take]s the answer in behind it again, so a slow answer
     * never holds up a set logged meanwhile. An answer overtaken by anything done behind the gate is read again
     * rather than taken, as it could bring back a finished workout or an older revision; after a couple of those
     * the gate is kept for the whole read. [otherwise] is the result when [prepare] says not to read.
     */
    suspend fun <R, T> readAround(
        prepare: suspend () -> Boolean,
        read: suspend (current: () -> Boolean) -> R,
        otherwise: () -> T,
        take: (R) -> T
    ): T {
        repeat(READS_OUTSIDE) {
            var turn = 0
            val ready = mutex.withLock { prepare().also { turn = turns } }
            if (!ready) return otherwise()
            val answer = read { turns == turn }
            mutex.withLock { if (turns == turn) return take(answer) }
        }
        return mutex.withLock { if (prepare()) take(read { true }) else otherwise() }
    }

    private companion object { const val READS_OUTSIDE = 2 }
}
