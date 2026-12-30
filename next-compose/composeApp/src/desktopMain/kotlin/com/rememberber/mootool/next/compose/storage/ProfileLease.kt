package com.rememberber.mootool.next.compose.storage

import java.nio.channels.FileChannel
import java.nio.channels.FileLock
import java.nio.channels.OverlappingFileLockException
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardOpenOption

/** Stable inode lock: never unlink or replace it on close. */
class ProfileLease private constructor(private val channel: FileChannel, private val lock: FileLock) : AutoCloseable {
    val isOpen: Boolean get() = lock.isValid
    override fun close() {
        try { if (lock.isValid) lock.release() } finally { channel.close() }
    }
    companion object {
        const val DATA_LOCK = ".next-compose-data.lock"
        fun acquire(path: Path): ProfileLease {
            Files.createDirectories(path.toAbsolutePath().parent)
            val channel = FileChannel.open(path, StandardOpenOption.CREATE, StandardOpenOption.WRITE, NOFOLLOW_LINKS)
            try {
                val lock = try { channel.tryLock() } catch (_: OverlappingFileLockException) { null }
                check(lock != null) { "This MooTool Compose profile is already in use" }
                return ProfileLease(channel, lock)
            } catch (error: Throwable) {
                channel.close()
                throw error
            }
        }
    }
}
