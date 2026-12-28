package com.workoutapp.wear.data

import android.content.Context
import androidx.work.Configuration
import androidx.work.WorkInfo
import androidx.work.WorkManager
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CompletableDeferred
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
        // The queue belongs to the process, so work an earlier test left would be kept in place of this one's.
        WorkManager.getInstance(context).cancelUniqueWork(SyncDispatcher.SYNC_WORK).result.get()
        dispatcher = SyncDispatcher(context) { }
    }

    @Test
    fun `edits made while one is being sent share the next send and leave the backoff running`() {
        val sends = AtomicInteger()
        val answer = CompletableDeferred<Unit>()
        val refused = SyncDispatcher(context) { if (sends.incrementAndGet() == 1) answer.await(); error("429") }
        refused.ensureRetry()
        val waiting = queued()

        refused.sendNow()
        await { sends.get() == 1 }
        assertEquals("An edit is sent at once", 1, sends.get())
        repeat(5) { refused.sendNow() }
        answer.complete(Unit)
        await { sends.get() == 2 }
        Thread.sleep(100)
        assertEquals("One more send carries all five", 2, sends.get())
        refused.sendNow()
        await { sends.get() == 3 }
        assertEquals("A later edit is sent again", 3, sends.get())
        assertEquals("Work restarted by an edit skips its backoff", waiting, queued())
    }

    private fun await(done: () -> Boolean) {
        val until = System.currentTimeMillis() + 5_000
        while (!done() && System.currentTimeMillis() < until) Thread.sleep(10)
    }

    @Test
    fun `an edit is backed by work before its send ends, and the work goes once it is sent`() {
        val answer = CompletableDeferred<Unit>()
        lateinit var sending: SyncDispatcher
        sending = SyncDispatcher(context) { answer.await(); sending.markSettled() }

        sending.sendNow()

        val net = WorkManager.getInstance(context).getWorkInfosForUniqueWork(SyncDispatcher.SYNC_WORK).get().single { !it.state.isFinished }
        assertEquals("It stays out of the direct send's way", 30_000L, net.initialDelayMillis)
        answer.complete(Unit)
        await { WorkManager.getInstance(context).getWorkInfoById(net.id).get()?.state == WorkInfo.State.CANCELLED }
        assertEquals(WorkInfo.State.CANCELLED, WorkManager.getInstance(context).getWorkInfoById(net.id).get()?.state)
    }

    @Test
    fun `the worker that empties the queue is not cancelled by its own success`() {
        val sending = SyncDispatcher(context) { CompletableDeferred<Unit>().await() }
        sending.sendNow()
        val net = queued()
        sending.markSettled(fromWorker = true)
        Thread.sleep(100)
        assertEquals(net, queued())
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

    @Test
    fun `work that fails after the queue was sent keeps its own backoff and is not left over`() {
        dispatcher.ensureRetry()
        val running = queued()
        dispatcher.markSettled()

        // The worker's own sync fails: it retries itself, so it is neither replaced nor restarted.
        dispatcher.retryingInWorker()
        assertEquals(running, queued())
        dispatcher.ensureRetry()
        assertEquals("The same outage keeps the same backoff", running, queued())
    }

    private fun queued() = WorkManager.getInstance(context).getWorkInfosForUniqueWork(SyncDispatcher.SYNC_WORK).get()
        .single { it.state == WorkInfo.State.ENQUEUED || it.state == WorkInfo.State.RUNNING }.id
}
