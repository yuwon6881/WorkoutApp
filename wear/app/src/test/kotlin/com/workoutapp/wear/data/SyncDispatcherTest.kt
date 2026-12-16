package com.workoutapp.wear.data

import android.content.Context
import androidx.work.Configuration
import androidx.work.WorkInfo
import androidx.work.WorkManager
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class SyncDispatcherTest {
    private lateinit var context: Context
    private lateinit var dispatcher: SyncDispatcher

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        if (!WorkManager.isInitialized()) {
            // Nothing here may run a worker: only what is queued matters.
            val idle = Executor { }
            WorkManager.initialize(context, Configuration.Builder().setExecutor(idle).setTaskExecutor(Executors.newSingleThreadExecutor()).build())
        }
        dispatcher = SyncDispatcher(context) { }
    }

    @Test
    fun `a failed sync keeps the waiting work and its backoff, while a new edit replaces it`() {
        dispatcher.ensureRetry()
        val waiting = queued()

        dispatcher.ensureRetry()
        assertEquals("A retry that restarts the work skips its backoff", waiting, queued())

        dispatcher.sendNow()
        assertNotEquals("A fresh edit must not sit behind an old backoff", waiting, queued())
    }

    private fun queued() = WorkManager.getInstance(context).getWorkInfosForUniqueWork(SyncDispatcher.SYNC_WORK).get()
        .single { it.state == WorkInfo.State.ENQUEUED || it.state == WorkInfo.State.RUNNING }.id
}
