package com.workoutapp.wear.data

import android.content.Context
import androidx.work.Configuration
import androidx.work.WorkInfo
import androidx.work.WorkManager
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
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
    fun `edits made while the server is refusing are each tried once and leave the backoff running`() {
        val sends = AtomicInteger()
        val refused = SyncDispatcher(context) { sends.incrementAndGet(); error("429") }
        refused.ensureRetry()
        val waiting = queued()

        repeat(5) { refused.sendNow() }
        val until = System.currentTimeMillis() + 5_000
        while (sends.get() < 5 && System.currentTimeMillis() < until) Thread.sleep(10)
        Thread.sleep(100)

        assertEquals("Every edit is still sent at once", 5, sends.get())
        assertEquals("Work restarted by an edit skips its backoff", waiting, queued())
    }

    @Test
    fun `an outage after the queue was sent starts a backoff of its own`() {
        dispatcher.ensureRetry()
        val old = queued()
        dispatcher.markSettled()

        dispatcher.ensureRetry()
        val fresh = queued()
        assertNotEquals("A new failure must not sit behind an old backoff", old, fresh)
        dispatcher.ensureRetry()
        assertEquals(fresh, queued())
    }

    private fun queued() = WorkManager.getInstance(context).getWorkInfosForUniqueWork(SyncDispatcher.SYNC_WORK).get()
        .single { it.state == WorkInfo.State.ENQUEUED || it.state == WorkInfo.State.RUNNING }.id
}
