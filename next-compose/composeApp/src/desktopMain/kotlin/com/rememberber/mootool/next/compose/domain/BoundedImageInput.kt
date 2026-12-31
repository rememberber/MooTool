package com.rememberber.mootool.next.compose.domain

import java.awt.image.BufferedImage
import java.io.ByteArrayInputStream
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.attribute.BasicFileAttributes
import javax.imageio.ImageIO
import javax.imageio.stream.MemoryCacheImageInputStream

/** Inspect encoded dimensions before raster allocation; never follow a source symlink. */
internal object BoundedImageInput {
    const val MAX_BYTES = 64 * 1024 * 1024
    const val MAX_EDGE = 16_000
    fun read(path: Path, maxBytes: Int = MAX_BYTES): ByteArray {
        fun attributes() = Files.readAttributes(path, BasicFileAttributes::class.java, LinkOption.NOFOLLOW_LINKS)
        val before = attributes()
        if (!before.isRegularFile) throw ImageException("invalid-image", "A regular image file is required")
        if (before.size() !in 1L..maxBytes.toLong()) throw ImageException("too-large", "Encoded image exceeds the byte limit")
        val bytes = Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS).use { it.readNBytes(maxBytes + 1) }
        val after = attributes()
        if (!after.isRegularFile || bytes.size.toLong() != before.size() || after.size() != before.size() ||
            after.lastModifiedTime() != before.lastModifiedTime() || after.fileKey() != before.fileKey())
            throw ImageException("invalid-image", "Image source changed during reading")
        return bytes
    }

    data class Metadata(val width: Int, val height: Int, val format: String)
    /** Header inspection without allocating a decoded raster. */
    fun inspect(bytes: ByteArray, maxBytes: Int = MAX_BYTES): Metadata {
        if (bytes.isEmpty() || bytes.size > maxBytes) throw ImageException("too-large", "Invalid encoded image size")
        try {
            MemoryCacheImageInputStream(ByteArrayInputStream(bytes)).use { input ->
                val readers = ImageIO.getImageReaders(input)
                if (!readers.hasNext()) throw ImageException("invalid-image", "Unsupported image format")
                val reader = readers.next()
                try {
                    reader.setInput(input, false, true)
                    val width = reader.getWidth(0)
                    val height = reader.getHeight(0)
                    guard(width, height)
                    if (reader.getNumImages(true) != 1) throw ImageException("invalid-image", "Only single-frame images are supported")
                    return Metadata(width, height, reader.formatName.lowercase(java.util.Locale.ROOT))
                } finally { reader.dispose() }
            }
        } catch (error: ImageException) { throw error }
        catch (_: Exception) { throw ImageException("invalid-image", "Unable to inspect image") }
    }

    fun decode(bytes: ByteArray, maxBytes: Int = MAX_BYTES, maxEdge: Int = MAX_EDGE,
               maxPixels: Long = ImageEngine.MAX_PIXELS): BufferedImage {
        if (bytes.isEmpty()) throw ImageException("invalid-image", "A valid image is required")
        if (bytes.size > maxBytes) throw ImageException("too-large", "Encoded image exceeds the byte limit")
        try {
            MemoryCacheImageInputStream(ByteArrayInputStream(bytes)).use { input ->
                val readers = ImageIO.getImageReaders(input)
                if (!readers.hasNext()) throw ImageException("invalid-image", "Unsupported image format")
                val reader = readers.next()
                try {
                    reader.setInput(input, false, true)
                    val width = reader.getWidth(0)
                    val height = reader.getHeight(0)
                    guard(width, height, maxEdge, maxPixels)
                    // Multi-frame images are not silently flattened into a single frame.
                    if (reader.getNumImages(true) != 1)
                        throw ImageException("invalid-image", "Only single-frame images are supported")
                    val image = reader.read(0) ?: throw ImageException("invalid-image", "Unable to read image")
                    guard(image.width, image.height, maxEdge, maxPixels)
                    return image
                } finally {
                    reader.dispose()
                }
            }
        } catch (error: ImageException) {
            throw error
        } catch (error: Exception) {
            throw ImageException("invalid-image", "Unable to read image")
        }
    }

    fun guard(width: Int, height: Int, maxEdge: Int = MAX_EDGE, maxPixels: Long = ImageEngine.MAX_PIXELS) {
        if (width <= 0 || height <= 0 || width > maxEdge || height > maxEdge ||
            width.toLong() * height > maxPixels)
            throw ImageException("too-large", "Image exceeds the raster limit")
    }
}
