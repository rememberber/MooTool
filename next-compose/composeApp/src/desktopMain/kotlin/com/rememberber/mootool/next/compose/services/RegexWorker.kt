package com.rememberber.mootool.next.compose.services

import com.rememberber.mootool.next.compose.domain.RegexEngine
import com.rememberber.mootool.next.compose.domain.RegexException
import com.rememberber.mootool.next.compose.domain.RegexOptions
import com.rememberber.mootool.next.compose.domain.RegexWiringPresentation
import com.rememberber.mootool.next.compose.domain.RegexWorkerRequest
import com.rememberber.mootool.next.compose.domain.RegexWorkerResponse
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.TimeUnit
import java.util.concurrent.Executors
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicBoolean

private const val MAX_INPUT_CHARS = 1_000_000
private const val MAX_PATTERN_CHARS = 32_768
private const val MAX_WIRE_BYTES = 8 * 1024 * 1024

object RegexWorker {
    private val codec = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    @JvmStatic
    fun main(args: Array<String>) {
        val bytes = System.`in`.readNBytes(MAX_WIRE_BYTES + 1)
        if (bytes.size > MAX_WIRE_BYTES) {
            System.out.write(codec.encodeToString(RegexWorkerResponse(ok = false, code = "limit", error = "limit")).toByteArray(Charsets.UTF_8))
            return
        }
        val request = codec.decodeFromString<RegexWorkerRequest>(bytes.toString(Charsets.UTF_8))
        if (request.pattern.length > MAX_PATTERN_CHARS || request.source.length > MAX_INPUT_CHARS ||
            request.maxMatches !in 1..RegexEngine.DEFAULT_MAX_MATCHES
        ) {
            System.out.write(codec.encodeToString(RegexWorkerResponse(ok = false, code = "limit", error = "limit")).toByteArray(Charsets.UTF_8))
            return
        }
        val response = when (
            val outcome = RegexWiringPresentation.runMatch(
                request.pattern,
                request.source,
                request.options,
                request.maxMatches,
            )
        ) {
            is RegexWiringPresentation.MatchOutcome.Success ->
                RegexWorkerResponse(ok = true, matches = outcome.matches)
            is RegexWiringPresentation.MatchOutcome.Failure -> {
                val error = outcome.error
                when (error) {
                    is RegexException ->
                        RegexWorkerResponse(ok = false, code = error.code, error = error.message ?: error.code)
                    else ->
                        RegexWorkerResponse(ok = false, code = "failed", error = error.message ?: "failed")
                }
            }
        }
        System.out.write(codec.encodeToString(response).toByteArray(Charsets.UTF_8))
        System.out.flush()
    }
}

class RegexWorkerClient(
    private val timeoutMs: Long = RegexEngine.DEFAULT_TIMEOUT_MS,
    private val javaHome: String = System.getProperty("java.home"),
    private val classpath: String = workerClasspath(),
    private val workerClass: String = RegexWorker::class.java.name,
) {
    private val codec = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val lock = Any()
    private var current: Process? = null
    private var generation = 0L
    private var active = false

    fun cancel() {
        synchronized(lock) {
            generation++
            active = false
            current?.destroyForcibly()
            current = null
        }
    }

    private fun failure(code: String) = RegexWorkerResponse(ok = false, code = code, error = code)

    fun match(pattern: String, source: String, options: RegexOptions, maxMatches: Int = RegexEngine.DEFAULT_MAX_MATCHES, cancelledByCaller: () -> Boolean = { false }): RegexWorkerResponse {
        if (pattern.length > MAX_PATTERN_CHARS || source.length > MAX_INPUT_CHARS ||
            maxMatches !in 1..RegexEngine.DEFAULT_MAX_MATCHES
        ) return failure("limit")
        val token = synchronized(lock) {
            if (cancelledByCaller()) return failure("cancelled")
            if (active) return failure("busy")
            active = true
            ++generation
        }
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs.coerceAtLeast(1))
        fun remaining() = (deadline - System.nanoTime()).coerceAtLeast(0)
        fun cancelled() = synchronized(lock) { token != generation || cancelledByCaller() }
        var argFile: Path? = null
        var process: Process? = null
        val exceeded = AtomicBoolean(false)
        val io = Executors.newFixedThreadPool(2) { runnable ->
            Thread(runnable, "regex-worker-io").apply { isDaemon = true }
        }
        try {
            val payload = codec.encodeToString(RegexWorkerRequest(pattern, source, options, maxMatches)).toByteArray(Charsets.UTF_8)
            if (payload.size > MAX_WIRE_BYTES) return failure("limit")
            val java = javaBinary(javaHome)
            val arg = Files.createTempFile("regex-worker", ".args")
            argFile = arg
            Files.writeString(arg, buildString {
                appendLine("-Xmx64m")
                appendLine("-Dfile.encoding=UTF-8")
                appendLine("-cp")
                appendLine(quoteArgument(classpath))
                appendLine(workerClass)
            })
            if (cancelled()) return failure("cancelled")
            val worker = ProcessBuilder(java.toString(), "@${arg.toAbsolutePath()}")
                .redirectError(ProcessBuilder.Redirect.DISCARD).start()
            process = worker
            synchronized(lock) {
                if (token != generation || cancelledByCaller()) {
                    worker.destroyForcibly()
                    return failure("cancelled")
                }
                current = worker
            }
            // Drain stdout concurrently with feeding stdin. A pipe can fill long before the
            // process exits; waiting first deadlocks even for legitimate large match results.
            val output = io.submit<ByteArray> {
                worker.inputStream.use { stream ->
                    val bytes = stream.readNBytes(MAX_WIRE_BYTES + 1)
                    if (bytes.size > MAX_WIRE_BYTES) {
                        exceeded.set(true)
                        worker.destroyForcibly()
                    }
                    bytes
                }
            }
            val input = io.submit<Unit> {
                worker.outputStream.use { stream -> stream.write(payload) }
            }
            if (!worker.waitFor(remaining(), TimeUnit.NANOSECONDS)) return failure(if (cancelled()) "cancelled" else "timeout")
            if (cancelled()) return failure("cancelled")
            val bytes = output.get(remaining(), TimeUnit.NANOSECONDS)
            if (exceeded.get() || bytes.size > MAX_WIRE_BYTES) return failure("limit")
            input.get(remaining(), TimeUnit.NANOSECONDS)
            if (worker.exitValue() != 0) return failure("failed")
            return runCatching { codec.decodeFromString<RegexWorkerResponse>(bytes.toString(Charsets.UTF_8)) }
                .getOrElse { failure("failed") }
        } catch (_: TimeoutException) {
            return failure(if (cancelled()) "cancelled" else "timeout")
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            return failure("cancelled")
        } catch (_: Exception) {
            // Never put worker output, regex text, source data or temporary paths in logs/UI.
            return failure(if (cancelled()) "cancelled" else if (exceeded.get()) "limit" else "worker-unavailable")
        } finally {
            process?.let { worker ->
                if (worker.isAlive) worker.destroyForcibly()
                runCatching { worker.waitFor(250, TimeUnit.MILLISECONDS) }
            }
            io.shutdownNow()
            synchronized(lock) {
                if (token == generation) {
                    current = null
                    active = false
                }
            }
            argFile?.let { runCatching { Files.deleteIfExists(it) } }
        }
    }

    companion object {
        fun workerClasspath(): String {
            val configured = System.getProperty("java.class.path").orEmpty()
            if (configured.isNotBlank()) return configured
            val location = RegexWorker::class.java.protectionDomain.codeSource?.location ?: return "."
            return Path.of(location.toURI()).toString()
        }

        fun javaBinary(javaHome: String): Path {
            val name = if (System.getProperty("os.name").orEmpty().lowercase().contains("win")) "java.exe" else "java"
            val executable = Path.of(javaHome, "bin", name)
            check(Files.isRegularFile(executable)) { "Bundled Java not found: $executable" }
            return executable
        }

        private fun quoteArgument(value: String): String {
            if (value.none { it.isWhitespace() }) return value
            return "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""
        }
    }
}
