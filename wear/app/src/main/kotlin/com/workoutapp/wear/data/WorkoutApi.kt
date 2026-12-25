package com.workoutapp.wear.data

import com.google.gson.Gson
import com.google.gson.JsonObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class ApiFailure(val statusCode: Int, message: String) : Exception(message)

class WorkoutApi(private val baseUrl: String, private val secureStore: SecureTokenStore) : WorkoutGateway {
    @Volatile private var integrationPending = false
    private val gson: Gson = WearGson
    /** The last full read and its tag, kept as one so two reads at once never pair a tag with the other's workout. */
    @Volatile private var lastRead: TaggedRead? = null

    private class TaggedRead(val etag: String, val response: ActiveWorkoutResponse)
    private class Answer(val status: Int, val text: String, val etag: String?)

    override suspend fun startPairing(): PairingStart {
        lastRead = null
        val deviceToken = secureStore.deviceToken()
        val body = JsonObject().apply {
            addProperty("deviceId", secureStore.deviceId())
            addProperty("deviceName", secureStore.deviceName())
            addProperty("deviceToken", deviceToken)
        }
        return request("/watch/pairing/start", "POST", body, pairingBootstrap = true)
    }

    override suspend fun pairingStatus(pairingId: String): PairingStatus {
        val body = JsonObject().apply {
            addProperty("pairingId", pairingId)
            addProperty("deviceToken", secureStore.deviceToken())
        }
        return request("/watch/pairing/status", "POST", body, pairingBootstrap = true)
    }

    override suspend fun active(): ActiveWorkoutResponse {
        val remembered = lastRead
        val answer = exchange("/watch/active", "GET", ifNoneMatch = remembered?.etag)
        if (remembered != null && answer.status == HttpURLConnection.HTTP_NOT_MODIFIED) return remembered.response
        val response = parse<ActiveWorkoutResponse>(answer)
        lastRead = answer.etag?.let { TaggedRead(it, response) }
        return response
    }

    override suspend fun start(templateId: String, mutationId: String): ActiveWorkoutResponse {
        val body = JsonObject().apply {
            addProperty("templateId", templateId)
            addProperty("mutationId", mutationId)
        }
        return request("/watch/workouts/start", "POST", body, readTimeoutMs = START_TIMEOUT_MS)
    }

    override suspend fun activeVersion(sessionId: String?, revision: Int?, waitSeconds: Int): ActiveVersion =
        activeVersion(sessionId, revision, waitSeconds, null)

    override suspend fun activeVersion(sessionId: String?, revision: Int?, waitSeconds: Int, sinceFocusAt: String?): ActiveVersion {
        val known = if (sessionId == null) "" else buildString {
            append("&sessionId=").append(sessionId)
            append("&sinceRevision=").append(revision ?: 0)
            if (!sinceFocusAt.isNullOrBlank()) {
                append("&sinceFocusAt=").append(java.net.URLEncoder.encode(sinceFocusAt, "UTF-8"))
            }
        }
        return request("/watch/active/version?wait=$waitSeconds$known", "GET", readTimeoutMs = waitSeconds * 1_000 + READ_TIMEOUT_MS)
    }

    override suspend fun setFocus(sessionId: String, exerciseId: String, occurredAt: String): WorkoutFocusResponse {
        val body = JsonObject().apply {
            addProperty("exerciseId", exerciseId)
            addProperty("occurredAt", occurredAt)
        }
        return request("/watch/workouts/$sessionId/focus", "POST", body)
    }

    override suspend fun workout(sessionId: String): WorkoutSession = request("/watch/workouts/$sessionId", "GET")

    override suspend fun send(operation: PendingOperation): WorkoutSession {
        val path = when (operation.type) {
            "set" -> "/watch/workouts/${operation.sessionId}/sets/${operation.setId}"
            "pause" -> "/watch/workouts/${operation.sessionId}/pause"
            "resume" -> "/watch/workouts/${operation.sessionId}/resume"
            "finish" -> "/watch/workouts/${operation.sessionId}/finish"
            "rest" -> "/watch/workouts/${operation.sessionId}/rest"
            else -> throw IllegalArgumentException("Unknown watch operation")
        }
        return request(path, if (operation.type == "set") "PATCH" else "POST", operation.requestJson)
    }

    override suspend fun revoke() {
        lastRead = null
        request<Unit>("/watch/session/revoke", "POST", JsonObject())
    }

    override suspend fun flushPendingIntegration() {
        if (!integrationPending) return
        request<Unit>("/watch/integrations/google-health/sync-data", "POST", JsonObject())
        integrationPending = false
    }

    private suspend inline fun <reified T> request(
        path: String,
        method: String,
        body: Any? = null,
        pairingBootstrap: Boolean = false,
        readTimeoutMs: Int = READ_TIMEOUT_MS
    ): T {
        val answer = exchange(path, method, body, pairingBootstrap, readTimeoutMs)
        return if (T::class.java == Unit::class.java) Unit as T else parse(answer)
    }

    private inline fun <reified T> parse(answer: Answer): T =
        gson.fromJson(answer.text, T::class.java) ?: throw ApiFailure(502, "WorkoutApp returned an empty response.")

    /**
     * One request and its whole answer; anything but success, or nothing new since [ifNoneMatch], throws.
     * An answer that is not WorkoutApp's own throws as a lost connection does, see [ServerAnswer].
     */
    private suspend fun exchange(
        path: String,
        method: String,
        body: Any? = null,
        pairingBootstrap: Boolean = false,
        readTimeoutMs: Int = READ_TIMEOUT_MS,
        ifNoneMatch: String? = null
    ): Answer = withContext(Dispatchers.IO) {
        val connection = (URL("${baseUrl.trimEnd('/')}/api$path").openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 8_000
            readTimeout = readTimeoutMs
            useCaches = false
            setRequestProperty("Accept", "application/json")
            if (path.endsWith("/finish")) setRequestProperty("X-Fitness-Integration-Dispatch", "deferred")
            if (pairingBootstrap) setRequestProperty("X-Workout-Wear-Client", "1")
            else secureStore.deviceToken().takeIf { secureStore.pendingPairing() == null || !path.endsWith("/status") }
                ?.let { setRequestProperty(DEVICE_TOKEN_HEADER, it) }
            if (ifNoneMatch != null) setRequestProperty("If-None-Match", ifNoneMatch)
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }

        // A blocking read ignores cancellation, so a wait given up on (the screen went off) is cut from here.
        val answered = AtomicBoolean()
        val cutOff = launch { try { awaitCancellation() } finally { if (!answered.get()) connection.disconnect() } }
        try {
            if (body != null) connection.outputStream.use { output ->
                val serialized = when (body) {
                    is String -> body
                    else -> gson.toJson(body)
                }
                output.write(serialized.toByteArray(Charsets.UTF_8))
            }
            val status = connection.timedResponse()
            if (status == HttpURLConnection.HTTP_NOT_MODIFIED && ifNoneMatch != null) {
                runCatching { connection.inputStream?.close() }
                return@withContext Answer(status, "", ifNoneMatch)
            }
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val responseText = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) {
                val refusal = ServerAnswer.refusal(status, responseText)
                if (status == 401) lastRead = null
                throw refusal
            }
            ServerAnswer.requireOurs(status, responseText)
            if (connection.getHeaderField("X-Fitness-Integration-Pending") == "1") integrationPending = true
            Answer(status, responseText, connection.getHeaderField("ETag"))
        } catch (failure: java.io.IOException) {
            // Answered connections are kept for the next request: a live workout asks every couple of
            // seconds, and a new secure connection each time costs the watch more than the answer.
            connection.disconnect()
            coroutineContext.ensureActive()
            throw failure
        } finally {
            answered.set(true)
            cutOff.cancel()
        }
    }

    /** Sends the request and reads its status, measuring this watch's clock against the server's on the way. */
    private fun HttpURLConnection.timedResponse(): Int {
        val sentMs = System.currentTimeMillis()
        val status = responseCode
        ServerClock.note(getHeaderField(ServerClock.HEADER), sentMs, System.currentTimeMillis())
        return status
    }

    companion object {
        private const val READ_TIMEOUT_MS = 12_000
        /** Planning every set of a workout takes the server longer than any other answer. */
        private const val START_TIMEOUT_MS = 25_000
        const val DEVICE_TOKEN_HEADER = "X-Workout-Device-Token"
    }
}
