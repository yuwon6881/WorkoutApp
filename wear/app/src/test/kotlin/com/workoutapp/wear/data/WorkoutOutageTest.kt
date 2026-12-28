package com.workoutapp.wear.data

import android.content.Context
import com.google.gson.GsonBuilder
import com.google.gson.JsonParser
import java.io.IOException
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * While WorkoutApp is down something else answers for it: Google's 404 page for a service that is not
 * there, a proxy's error page, a hotel's sign-in page. None of them knows whether a workout or a pairing
 * still exists, so none may cost the watch either one.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class WorkoutOutageTest {
    private lateinit var context: Context
    private lateinit var store: WorkoutStore
    private lateinit var server: LocalServer
    private val gson = GsonBuilder().serializeNulls().create()

    @Before
    fun setUp() {
        context = RuntimeEnvironment.getApplication()
        server = LocalServer { MISSING_SERVICE }
        openStore()
    }

    @After
    fun tearDown() {
        store.close()
        server.close()
        context.deleteDatabase("workout-wear.db")
    }

    @Test
    fun `queued sets and a finish outlast every page that is not WorkoutApp's and are sent once it is back`() = runBlocking {
        STAND_INS.forEach { (what, page) ->
            store.close()
            openStore()
            queueWorkout()
            server.requests.clear()
            server.answer = { page }

            val down = coordinator().syncPending()

            assertTrue("$what should leave the queue waiting", down.retryable)
            assertEquals(what, WorkoutSyncCoordinator.OFFLINE_MESSAGE, down.message)
            assertEquals(what, listOf("pause-1", "set-1", "finish-1"), store.pendingOperations().map { it.id })
            assertEquals(what, true, store.readSnapshot()?.pendingFinish)
            assertNull("$what must not be explained as a closed workout", store.notice.value)

            server.answer = workoutApp()
            val back = coordinator().syncPending()

            assertTrue("$what: the finish should be saved after the outage", back.finished)
            assertTrue(what, store.pendingOperations().isEmpty())
            assertEquals(what, listOf("pause-1", "set-1", "finish-1"), server.requests.filter { it.method == "POST" }.map(::mutationId).takeLast(3))
        }
    }

    @Test
    fun `a workout WorkoutApp itself says is gone is still released with its values`() = runBlocking {
        queueWorkout()
        server.answer = { json(404, """{"message":"This workout is no longer active in WorkoutApp."}""") }

        val outcome = coordinator().syncPending()

        assertFalse(outcome.pending)
        assertTrue(store.pendingOperations().isEmpty())
        assertNull(store.readSnapshot())
        assertTrue(store.notice.value.orEmpty().contains("Not saved"))
    }

    @Test
    fun `a refusal in WorkoutApp's own words keeps its status and message`() = runBlocking {
        server.answer = { json(503, """{"message":"Fitness Account is temporarily unavailable."}""") }

        val refusal = runCatching { api().active() }.exceptionOrNull() as ApiFailure

        assertEquals(503, refusal.statusCode)
        assertEquals("Fitness Account is temporarily unavailable.", refusal.message)
    }

    @Test
    fun `a page that is not WorkoutApp's never counts as a disconnected watch`() = runBlocking {
        server.answer = { SIGN_IN_PAGE }
        assertTrue(runCatching { api().revoke() }.exceptionOrNull() is IOException)
        assertTrue(runCatching { api().active() }.exceptionOrNull() is IOException)

        server.answer = { LocalAnswer(204, null, "") }
        api().revoke()
    }

    @Test
    fun `a pairing on screen outlasts an outage and only WorkoutApp can end it`() = runBlocking {
        val repository = WorkoutRepository(context, server.origin)
        repository.secureStore.holdToken()
        repository.secureStore.savePendingPairing("pairing-1", "123456", "2026-12-25T10:05:00Z")

        STAND_INS.forEach { (what, page) ->
            server.answer = { page }
            assertTrue(what, runCatching { repository.pollPairing() }.exceptionOrNull() is IOException)
            assertNotNull(what, repository.secureStore.pendingPairing())
            assertTrue(what, repository.secureStore.hasStoredDeviceToken())
        }

        server.answer = { json(404, """{"message":"That watch pairing has expired. Start pairing again."}""") }
        assertEquals("expired", repository.pollPairing().status)
        assertNull(repository.secureStore.pendingPairing())
        assertFalse(repository.secureStore.hasStoredDeviceToken())
    }

    @Test
    fun `a finish that cannot be sent leaves the watch knowing it is offline`() = runBlocking {
        val repository = WorkoutRepository(context, server.origin)
        repository.store.clearAll()
        repository.secureStore.holdToken()
        repository.secureStore.markPaired()
        try {
            queueWorkout(repository.store)

            assertTrue(FailureText.isOutage(runCatching { repository.refresh() }.exceptionOrNull()!!))
            assertEquals(3, repository.store.pendingOperations().size)
        } finally {
            repository.store.clearAll()
        }
    }

    private fun openStore() {
        context.deleteDatabase("workout-wear.db")
        context.getSharedPreferences("workout-wear-notices", Context.MODE_PRIVATE).edit().clear().commit()
        store = WorkoutStore(context)
    }

    private fun api() = WorkoutApi(server.origin, SecureTokenStore(context).apply { holdToken() })

    private fun coordinator(): WorkoutSyncCoordinator {
        val api = api()
        // Android sends PATCH and the JVM under these tests refuses to, so a set takes a POST route here.
        return WorkoutSyncCoordinator(context, store, object : WorkoutGateway by api {
            override suspend fun send(operation: PendingOperation): WorkoutSession =
                api.send(if (operation.type == "set") operation.copy(type = "rest") else operation)
        })
    }

    private fun queueWorkout(store: WorkoutStore = this.store) {
        val session = session(revision = 4)
        val snapshot = WorkoutSnapshot(session, "kg", 90, activeExerciseId = "exercise-1")
        store.enqueue(snapshot, operation("pause-1", "pause", """"occurredAt":"2026-09-25T10:00:00Z""""))
        store.enqueue(snapshot, operation("set-1", "set", """"weightKg":60,"reps":8,"rpe":8,"rir":"2","done":true""", setId = "s1"))
        store.enqueue(snapshot.copy(pendingFinish = true), operation("finish-1", "finish", """"finishedAt":"2026-09-25T10:10:00Z""""))
    }

    /** Takes every edit, one revision each, as the API does. */
    private fun workoutApp(): (LocalRequest) -> LocalAnswer {
        var revision = 4
        return { request ->
            if (request.method == "POST") revision++
            val finished = request.path.endsWith("/finish")
            json(200, gson.toJson(session(revision).copy(active = !finished, finishedAt = if (finished) "2026-09-25T10:10:00Z" else null)))
        }
    }

    private fun mutationId(request: LocalRequest) = JsonParser.parseString(request.body).asJsonObject["mutationId"].asString

    private fun session(revision: Int) = WorkoutSession(
        id = "workout-1",
        revision = revision,
        exercises = listOf(WorkoutExercise(
            id = "exercise-1", name = "Bench press", prescription = listOf(SetPrescription(8, 10)),
            sets = listOf(WorkoutSet(id = "s1", position = 0))
        ))
    )

    private fun operation(id: String, type: String, values: String, setId: String? = null) = PendingOperation(
        sequence = 0, id = id, type = type, sessionId = "workout-1", setId = setId, revision = 4,
        requestJson = """{"revision":4,"mutationId":"$id",$values}""",
        baselineJson = gson.toJson(session(4)), createdAt = "2026-09-25T10:00:00Z", attempted = false
    )

    /** The watch's key store does not exist off a device, so the token is placed where a read one is kept. */
    private fun SecureTokenStore.holdToken() {
        mapOf("cachedDeviceToken" to "test-token", "cachedTokenLoaded" to true).forEach { (name, value) ->
            SecureTokenStore::class.java.getDeclaredField(name).apply { isAccessible = true }.set(this, value)
        }
    }

    private companion object {
        fun json(status: Int, body: String) = LocalAnswer(status, "application/json; charset=utf-8", body)
        fun html(status: Int) = LocalAnswer(status, "text/html; charset=UTF-8", "<!DOCTYPE html><html><title>Error $status</title><p>Page not found</html>")

        val MISSING_SERVICE = html(404)
        val SIGN_IN_PAGE = html(200)
        val STAND_INS = listOf(
            "Google's page for a missing service" to MISSING_SERVICE,
            "a hotel sign-in page" to SIGN_IN_PAGE,
            "a sign-in page refusing access" to html(401),
            "a proxy refusing access" to html(403),
            "a bad gateway page" to html(502),
            "an empty unavailable answer" to LocalAnswer(503, null, ""),
            // WorkoutApp gives its reason with each of these; without one, something else answered.
            "an empty missing answer" to LocalAnswer(404, null, ""),
            "an empty refusal" to LocalAnswer(401, null, ""),
            "an empty busy answer" to LocalAnswer(429, null, ""),
            "a plain text timeout" to LocalAnswer(504, "text/plain", "upstream request timeout"),
            "a host's own JSON 404" to json(404, """{"error":{"code":"404","message":"The page could not be found"}}""")
        )
    }
}
