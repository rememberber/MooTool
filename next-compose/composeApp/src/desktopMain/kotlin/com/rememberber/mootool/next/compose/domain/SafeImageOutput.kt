package com.rememberber.mootool.next.compose.domain

import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption

/** Publish complete encoded files without overwriting unrelated files or symbolic links. */
internal object SafeImageOutput {
    fun create(destination: Path, bytes: ByteArray) {
        val target = destination.toAbsolutePath().normalize()
        if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) throw java.nio.file.FileAlreadyExistsException(target.toString())
        val temp = stage(target, bytes)
        try {
            Files.createLink(target, temp)
        } finally { Files.deleteIfExists(temp) }
    }

    fun replaceExact(destination: Path, expected: ByteArray, bytes: ByteArray) {
        val target = destination.toAbsolutePath().normalize()
        val original = BoundedImageInput.read(target)
        if (!original.contentEquals(expected)) throw ImageException("changed", "Source image changed")
        val temp = stage(target, bytes)
        try {
            if (!BoundedImageInput.read(target).contentEquals(expected)) throw ImageException("changed", "Source image changed")
            Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally { Files.deleteIfExists(temp) }
    }

    private fun stage(target: Path, bytes: ByteArray): Path {
        require(bytes.isNotEmpty() && bytes.size <= BoundedImageInput.MAX_BYTES)
        val parent = target.parent ?: throw java.io.IOException("Missing destination directory")
        if (!Files.isDirectory(parent)) throw java.io.IOException("Missing destination directory")
        val temp = Files.createTempFile(parent, ".mootool-image-", ".tmp")
        try {
            FileChannel.open(temp, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS).use { channel ->
                val buffer = ByteBuffer.wrap(bytes)
                while (buffer.hasRemaining()) channel.write(buffer)
                channel.force(true)
            }
            return temp
        } catch (error: Throwable) {
            Files.deleteIfExists(temp)
            throw error
        }
    }
}
