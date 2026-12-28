package com.workoutapp.wear.service

import android.app.Application
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ServiceStartsTest {
    private val application: Application = RuntimeEnvironment.getApplication()
    private val calls = Shadows.shadowOf(application)

    @Before
    fun setUp() = settle()

    @After
    fun tearDown() = settle()

    @Test
    fun `a service still on its way to the foreground is not stopped, which would close the app`() {
        WorkoutOngoingService.start(application, "Push")
        WorkoutOngoingService.start(application, "Push")
        WorkoutOngoingService.stop(application)
        assertNull(calls.nextStoppedService)

        ServiceStarts.arrived()
        WorkoutOngoingService.stop(application)
        assertNull("One of the two is still coming", calls.nextStoppedService)

        ServiceStarts.arrived()
        WorkoutOngoingService.stop(application)
        assertEquals(WorkoutOngoingService::class.java.name, calls.nextStoppedService?.component?.className)
    }

    /** Starts are counted for the whole process, which earlier tests share. */
    private fun settle() = repeat(100) { ServiceStarts.arrived() }
}
