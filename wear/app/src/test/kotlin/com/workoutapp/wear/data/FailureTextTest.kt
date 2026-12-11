package com.workoutapp.wear.data

import com.google.gson.JsonSyntaxException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import org.junit.Assert.assertEquals
import org.junit.Test

class FailureTextTest {
    private val fallback = "WorkoutApp could not complete that action."

    @Test
    fun lostConnectionNeverShowsExceptionText() {
        assertEquals(FailureText.OFFLINE, FailureText.of(ConnectException("Failed to connect to /127.0.0.1:5183"), fallback))
        assertEquals(FailureText.OFFLINE, FailureText.of(UnknownHostException("Unable to resolve host \"workout-api\""), fallback))
        assertEquals("Offline.", FailureText.of(SocketTimeoutException("timeout"), fallback, offline = "Offline."))
    }

    @Test
    fun writtenMessagesPassThrough() {
        assertEquals("This workout is already finished.", FailureText.of(ApiFailure(409, "This workout is already finished."), fallback))
        assertEquals("Enter between 1 and 1000 reps.", FailureText.of(IllegalArgumentException("Enter between 1 and 1000 reps."), fallback))
        assertEquals("Resume the workout before logging a set.", FailureText.of(IllegalStateException("Resume the workout before logging a set."), fallback))
    }

    @Test
    fun platformFailuresFallBack() {
        assertEquals(fallback, FailureText.of(NumberFormatException("For input string: \"x\""), fallback))
        assertEquals(fallback, FailureText.of(JsonSyntaxException("Expected BEGIN_OBJECT"), fallback))
        assertEquals(fallback, FailureText.of(IllegalStateException(), fallback))
        assertEquals(fallback, FailureText.of(NullPointerException("boom"), fallback))
    }
}
