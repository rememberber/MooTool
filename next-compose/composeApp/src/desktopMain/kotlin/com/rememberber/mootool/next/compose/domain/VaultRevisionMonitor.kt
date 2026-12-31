package com.rememberber.mootool.next.compose.domain

import java.io.IOException
import java.io.UncheckedIOException
import java.nio.file.NoSuchFileException
import java.nio.file.Files
import java.nio.file.Path
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.io.path.exists
import kotlin.io.path.isDirectory
import kotlin.io.path.isRegularFile
import kotlin.io.path.isSymbolicLink
import kotlin.io.path.pathString
import kotlin.io.path.relativeTo
import kotlin.streams.asSequence

class VaultRevisionMonitor(
    private val root: Path,
    private val ignoreAttachments: Boolean,
    private val intervalMs: Long = 400L,
    private val onChanged: (List<String>) -> Unit
) : AutoCloseable {
    private val expectedHashes = ConcurrentHashMap<String, String>()
    private val closed = AtomicBoolean(false)
    private val started = AtomicBoolean(false)
    private val stateLock = Any()
    // A poll can hash a large vault outside the lock. Never commit a scan
    // which began before an explicit baseline/own-delete transaction.
    private var baselineGeneration = 0L
    @Volatile var previous: Map<String, String> = emptyMap()
        private set
    private var worker: Thread? = null

    fun noteOwnWrite(relativePath: String, hash: String) {
        expectedHashes[relativePath.replace('\\', '/')] = hash
    }

    /** 跨产品导入/备份恢复等批量磁盘变更后，避免下一轮轮询把整库当作外部变更（配合 `sessionGeneration`）。 */
    fun rebaseline() {
        synchronized(stateLock) {
            baselineGeneration++
            previous = snapshot()
            expectedHashes.clear()
        }
    }

    /**
     * Serialize a confirmed local deletion with poll commit, and suppress
     * only deletion of the selected relative path and its descendants.
     * Unlike a whole-vault rebaseline, unrelated external edits stay visible.
     * On an exception, leave the baseline intact so partial changes are reported.
     */
    fun <T> ownDelete(relativePath: String, delete: () -> T): T = synchronized(stateLock) {
        val target = relativePath.replace('\\', '/').trimEnd('/')
        require(target.isNotBlank() && !target.startsWith('/') &&
            target.split('/').none { it.isBlank() || it == "." || it == ".." })
        baselineGeneration++
        val result = delete()
        fun isTarget(path: String) = path == target || path.startsWith("$target/")
        previous = previous.filterKeys { !isTarget(it) }
        expectedHashes.keys.removeIf(::isTarget)
        result
    }

    fun snapshot(): Map<String, String> {
        val base = root.toAbsolutePath().normalize().let { if (it.exists()) it.toRealPath() else it }
        if (!base.exists() || !base.isDirectory()) return emptyMap()
        return Files.walk(base).use { stream ->
            stream.asSequence()
                .filter { it != base && it.isRegularFile() && !it.isSymbolicLink() }
                .mapNotNull { path ->
                    val relative = path.relativeTo(base).pathString.replace('\\', '/')
                    if (VaultConflictEngine.shouldIgnore(relative, ignoreAttachments)) null
                    else fingerprint(path)?.let { relative to it }
                }
                .toMap()
        }
    }

    fun diff(old: Map<String, String>, next: Map<String, String>): List<String> {
        return (old.keys + next.keys).filter { old[it] != next[it] }.sorted()
    }

    fun start() {
        check(started.compareAndSet(false, true)) { "VaultRevisionMonitor already started" }
        synchronized(stateLock) {
            previous = snapshot()
        }
        worker = Thread(
            {
                while (!closed.get()) {
                    try {
                        Thread.sleep(intervalMs.coerceAtLeast(50L))
                    } catch (_: InterruptedException) {
                        break
                    }
                    if (closed.get()) break
                    val changed = pollOnce()
                    if (changed.isNotEmpty()) onChanged(changed)
                }
            },
            "next-compose-vault-watch"
        )
        worker?.isDaemon = true
        worker?.start()
    }

    /** A single poll; the reader parameter also permits deterministic concurrent
     * scan testing with actual disk snapshots, without changing worker timing. */
    internal fun pollOnce(readSnapshot: () -> Map<String, String> = ::snapshot): List<String> {
        val generation = synchronized(stateLock) { baselineGeneration }
        val next = try {
            readSnapshot()
        } catch (failure: IOException) {
            // A path can disappear during Files.walk. Do not publish a
            // partial scan or terminate the monitor on an invalidated scan.
            if (synchronized(stateLock) { generation != baselineGeneration || closed.get() } ||
                failure is NoSuchFileException) return emptyList()
            throw failure
        } catch (failure: UncheckedIOException) {
            if (synchronized(stateLock) { generation != baselineGeneration || closed.get() } ||
                failure.cause is NoSuchFileException) return emptyList()
            throw failure
        }
        return synchronized(stateLock) {
            if (generation != baselineGeneration || closed.get()) return@synchronized emptyList()
            diff(previous, next).filter { path ->
                val expected = expectedHashes[path]
                val actual = next[path]
                if (expected != null && actual == expected) {
                    expectedHashes.remove(path)
                    false
                } else {
                    true
                }
            }.also { previous = next }
        }
    }

    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        worker?.interrupt()
        worker = null
    }

    private fun fingerprint(path: Path): String? {
        return try {
            val size = Files.size(path)
            if (size > VaultConflictEngine.MAX_HASH_BYTES) "size:$size"
            else VaultConflictEngine.sha256(Files.readAllBytes(path))
        } catch (_: Exception) {
            null
        }
    }
}
