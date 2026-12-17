package com.workoutapp.wear.data

import java.time.Instant
import kotlin.math.abs

/**
 * How far this watch's clock is from the server's. Workout times the server stores (a rest's
 * deadline, a pause) are in server time; countdowns and alerts here run on the watch's own clock.
 * Converting at that border keeps the watch and the phone on the same second of the same rest even
 * when their clocks disagree. Mirrors `web/src/lib/serverClock.ts`.
 */
object ServerClock {
    const val HEADER = "X-Workout-Time"
    /** A slow answer says little: the clock could be anywhere within half its round trip. */
    private const val MAX_ROUND_TRIP_MS = 2_000L
    /** Watch clocks drift, so even a very good measurement is replaced in time. */
    private const val SAMPLE_LIFE_MS = 10 * 60_000L
    private const val CLOCK_CHANGED_MS = 250L

    private data class Sample(val offsetMs: Long, val roundTripMs: Long, val atMs: Long)

    @Volatile private var best: Sample? = null

    /** Takes one answer's header ("arrived left", server milliseconds) with when the request left and its answer arrived. */
    @Synchronized
    fun note(header: String?, sentMs: Long, receivedMs: Long) {
        val parts = header?.split(' ')?.mapNotNull(String::toLongOrNull)?.takeIf { it.size == 2 } ?: return
        val (arrived, left) = parts
        val roundTripMs = receivedMs - sentMs - (left - arrived)
        if (roundTripMs !in 0..MAX_ROUND_TRIP_MS) return
        val offsetMs = ((arrived - sentMs) + (left - receivedMs)) / 2
        val held = best
        if (held != null && roundTripMs > held.roundTripMs && abs(receivedMs - held.atMs) < SAMPLE_LIFE_MS &&
            abs(offsetMs - held.offsetMs) <= (roundTripMs + held.roundTripMs) / 2 + CLOCK_CHANGED_MS) return
        best = Sample(offsetMs, roundTripMs, receivedMs)
    }

    fun toServer(watchMs: Long): Long = watchMs + (best?.offsetMs ?: 0L)
    fun toWatch(serverMs: Long): Long = serverMs - (best?.offsetMs ?: 0L)

    /** Now, as the server would stamp it. */
    fun now(): Instant = Instant.ofEpochMilli(toServer(System.currentTimeMillis()))

    /** A stored server time on this watch's clock, or null when it is missing or unreadable. */
    fun watchMs(serverTime: String?): Long? =
        serverTime?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }?.let(::toWatch)

    internal fun reset() { best = null }
}
