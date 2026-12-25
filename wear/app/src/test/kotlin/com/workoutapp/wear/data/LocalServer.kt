package com.workoutapp.wear.data

import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/** What a server on this machine answers, so the watch's own HTTP code is what gets tested. */
data class LocalAnswer(val status: Int, val contentType: String?, val body: String)

data class LocalRequest(val method: String, val path: String, val body: String)

/** The plainest HTTP server there is: one request per connection, answered by [answer]. */
class LocalServer(@Volatile var answer: (LocalRequest) -> LocalAnswer) : AutoCloseable {
    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val requests = CopyOnWriteArrayList<LocalRequest>()
    val origin = "http://127.0.0.1:${socket.localPort}"

    init {
        thread(isDaemon = true, name = "local-server") {
            while (!socket.isClosed) {
                val client = try { socket.accept() } catch (_: java.io.IOException) { break }
                client.use(::serve)
            }
        }
    }

    private fun serve(client: Socket) {
        val input = client.getInputStream()
        val head = StringBuilder()
        while (!head.endsWith("\r\n\r\n")) {
            val next = input.read()
            if (next < 0) return
            head.append(next.toChar())
        }
        val lines = head.lines()
        val (method, path) = lines.first().split(' ')
        val length = lines.firstOrNull { it.startsWith("Content-Length:", ignoreCase = true) }?.substringAfter(':')?.trim()?.toInt() ?: 0
        val request = LocalRequest(method, path, String(input.readNBytes(length), Charsets.UTF_8))
        requests.add(request)
        val reply = answer(request)
        val body = reply.body.toByteArray(Charsets.UTF_8)
        val type = reply.contentType?.let { "Content-Type: $it\r\n" }.orEmpty()
        client.getOutputStream().apply {
            write("HTTP/1.1 ${reply.status} Answer\r\n${type}Content-Length: ${body.size}\r\nConnection: close\r\n\r\n".toByteArray())
            write(body)
            flush()
        }
    }

    override fun close() = socket.close()
}
