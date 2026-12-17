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
    @Volatile private var lastActiveEtag: String? = null
    @Volatile private var lastActiveResponse: ActiveWorkoutResponse? = null

    override suspend fun startPairing(): PairingStart {
        lastActiveEtag = null
        lastActiveResponse = null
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

    override suspend fun active(): ActiveWorkoutResponse = when (val result = activeIfModified()) {
        is ActivePollResult.Updated -> result.response
        ActivePollResult.NotModified -> lastActiveResponse ?: requestActive(null).let {
            (it as? ActivePollResult.Updated)?.response ?: throw ApiFailure(500, "WorkoutApp could not complete that request.")
        }
    }

    override suspend fun activeIfModified(): ActivePollResult {
        val rememberedTag = lastActiveEtag
        if (rememberedTag != null) {
            val result = requestActive(rememberedTag)
            if (result != null) return result
            // A 304 arrived but nothing was remembered; retry once without the header.
        }
        return requestActive(null) ?: throw ApiFailure(500, "WorkoutApp could not complete that request.")
    }

    override suspend fun activeVersion(sessionId: String?, revision: Int?, waitSeconds: Int): ActiveVersion {
        val known = if (sessionId == null) "" else "&sessionId=$sessionId&sinceRevision=${revision ?: 0}"
        return request("/watch/active/version?wait=$waitSeconds$known", "GET", readTimeoutMs = waitSeconds * 1_000 + READ_TIMEOUT_MS)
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
        lastActiveEtag = null
        lastActiveResponse = null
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
    ): T = withContext(Dispatchers.IO) {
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
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val responseText = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) {
                if (status == 401) {
                    lastActiveEtag = null
                    lastActiveResponse = null
                }
                val error = runCatching { gson.fromJson(responseText, ApiErrorBody::class.java)?.message }.getOrNull()
                throw ApiFailure(status, error ?: "WorkoutApp could not complete that request.")
            }
            if (connection.getHeaderField("X-Fitness-Integration-Pending") == "1") integrationPending = true
            if (T::class.java == Unit::class.java) Unit as T
            else if (responseText.isBlank()) throw ApiFailure(502, "WorkoutApp returned an empty response.")
            else gson.fromJson(responseText, T::class.java)
                ?: throw ApiFailure(502, "WorkoutApp returned an empty response.")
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

    private suspend fun requestActive(ifNoneMatch: String?): ActivePollResult? = withContext(Dispatchers.IO) {
        val connection = (URL("${baseUrl.trimEnd('/')}/api/watch/active").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 8_000
            readTimeout = READ_TIMEOUT_MS
            useCaches = false
            setRequestProperty("Accept", "application/json")
            secureStore.deviceToken().takeIf { secureStore.pendingPairing() == null }
                ?.let { setRequestProperty(DEVICE_TOKEN_HEADER, it) }
            if (ifNoneMatch != null) setRequestProperty("If-None-Match", ifNoneMatch)
        }

        try {
            val status = connection.timedResponse()
            if (status == 304) {
                runCatching { connection.inputStream?.close() }
                return@withContext if (lastActiveResponse != null) ActivePollResult.NotModified else null
            }
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val responseText = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (status !in 200..299) {
                if (status == 401) {
                    lastActiveEtag = null
                    lastActiveResponse = null
                }
                val error = runCatching { gson.fromJson(responseText, ApiErrorBody::class.java)?.message }.getOrNull()
                throw ApiFailure(status, error ?: "WorkoutApp could not complete that request.")
            }
            if (connection.getHeaderField("X-Fitness-Integration-Pending") == "1") integrationPending = true
            val parsed = gson.fromJson(responseText, ActiveWorkoutResponse::class.java)
                ?: throw ApiFailure(502, "WorkoutApp returned an empty response.")
            lastActiveEtag = connection.getHeaderField("ETag")
            lastActiveResponse = parsed
            ActivePollResult.Updated(parsed)
        } catch (failure: java.io.IOException) {
            // Answered connections are kept for the next request: a live workout asks every couple of
            // seconds, and a new secure connection each time costs the watch more than the answer.
            connection.disconnect()
            throw failure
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
        const val DEVICE_TOKEN_HEADER = "X-Workout-Device-Token"
    }
}
