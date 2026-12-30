package com.rememberber.mootool.next.compose.storage

import com.rememberber.mootool.next.compose.app.AppDirectories
import com.rememberber.mootool.next.compose.domain.BoundedImageInput
import com.rememberber.mootool.next.compose.domain.ImageOrientation
import com.rememberber.mootool.next.compose.domain.ImageEngine
import com.rememberber.mootool.next.compose.domain.ImageException
import com.rememberber.mootool.next.compose.domain.ImageOutputFormat
import com.rememberber.mootool.next.compose.domain.SafeImageOutput
import java.awt.image.BufferedImage
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.time.Instant
import kotlin.io.path.exists
import kotlin.io.path.extension
import kotlin.io.path.fileSize
import kotlin.io.path.getLastModifiedTime
import kotlin.io.path.isRegularFile
import kotlin.io.path.listDirectoryEntries
import kotlin.io.path.name
import kotlin.io.path.readBytes
import kotlin.io.path.writeBytes

data class ImageAssetSummary(
    val name: String,
    val size: Long,
    val width: Int,
    val height: Int,
    val modifiedTime: String
)

data class ImageAsset(
    val name: String,
    val size: Long,
    val width: Int,
    val height: Int,
    val modifiedTime: String,
    val bytes: ByteArray,
    val image: BufferedImage
)

class ImageLibraryStore(private val root: Path) {
    constructor(directories: AppDirectories) : this(directories.dataRoot.resolve("images"))

    private var rootIdentity: Pair<Path,Any?>? = null
    fun list(checkActive: () -> Unit = {}): List<ImageAssetSummary> {
        ensureRoot()
        val rows=mutableListOf<ImageAssetSummary>()
        Files.newDirectoryStream(root).use { stream ->
            var count=0
            for(path in stream) {
                checkActive()
                if(!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)||!supported(path.extension))continue
                if(++count>MAX_ASSETS)throw ImageException("library-limit","Image library exceeds the supported list size")
                runCatching { summary(path.name) }.getOrNull()?.let(rows::add)
            }
        }
        return rows.sortedByDescending { it.modifiedTime }
    }

    fun read(name: String): ImageAsset {
        val path = resolve(name)
        if (!path.exists()) throw ImageException("missing", "File not found")
        val bytes = ImageEngine.readFile(path)
        val image = ImageEngine.decode(bytes)
        val stat = Files.getLastModifiedTime(path)
        return ImageAsset(
            name = sanitize(name),
            size = path.fileSize(),
            width = image.width,
            height = image.height,
            modifiedTime = Instant.ofEpochMilli(stat.toMillis()).toString(),
            bytes = bytes,
            image = image
        )
    }

    fun importFiles(paths: List<Path>, checkActive: () -> Unit = {}): List<ImageAssetSummary> {
        ensureRoot()
        val imported = mutableListOf<ImageAssetSummary>()
        if (paths.size > ImageEngine.MAX_BATCH) throw ImageException("too-many", "At most 20 images")
        for (source in paths) {
            checkActive()
            if (!supported(source.extension)) continue
            val bytes = runCatching { ImageEngine.readFile(source) }.getOrNull() ?: continue
            val meta = runCatching { BoundedImageInput.inspect(bytes).also { ImageEngine.decode(bytes) } }.getOrNull() ?: continue
            if (!matchesFormat(source.extension, meta.format)) continue
            val name = uniqueName(source.fileName.toString())
            checkActive()
            SafeImageOutput.create(resolve(name), bytes)
            imported += summary(name)
        }
        return imported
    }

    fun save(name: String, image: BufferedImage, jpeg: Boolean = false): ImageAssetSummary {
        val requested = sanitize(name)
        val format = if (jpeg || ImageEngine.isJpegName(requested)) ImageOutputFormat.Jpeg else ImageOutputFormat.Png
        return saveEncoded(requested, ImageEngine.encode(image, format, 0.92f), format)
    }

    fun saveBytes(name: String, bytes: ByteArray): ImageAssetSummary {
        val format=BoundedImageInput.inspect(bytes).format
        return when(format){
            "png"->saveEncoded(name,bytes,ImageOutputFormat.Png)
            "jpg","jpeg"->saveEncoded(name,bytes,ImageOutputFormat.Jpeg)
            else->save(name,ImageEngine.decode(bytes),ImageEngine.isJpegName(name))
        }
    }

    /** Keep creates a unique new file; overwrite is limited to the exact original and format. */
    fun saveEncoded(name: String, bytes: ByteArray, format: ImageOutputFormat, replace: ImageAsset? = null): ImageAssetSummary {
        ensureRoot()
        require(format != ImageOutputFormat.Auto)
        val meta = BoundedImageInput.inspect(bytes)
        if (!matchesFormat(if (format == ImageOutputFormat.Jpeg) "jpg" else "png", meta.format))
            throw ImageException("format-change", "Encoded image does not match the requested format")
        val image = ImageEngine.decode(bytes)
        val requested = sanitize(name)
        val extension = requested.substringAfterLast('.', "").lowercase()
        val stored = if (format == ImageOutputFormat.Jpeg) {
            if (extension == "jpg" || extension == "jpeg") requested else "${requested.substringBeforeLast('.', requested)}.jpg"
        } else {
            "${requested.substringBeforeLast('.', requested)}.png"
        }
        val actualName = if (replace == null) uniqueName(stored) else {
            if (!replace.name.equals(stored, ignoreCase = true) || ImageEngine.isJpegName(replace.name) != (format == ImageOutputFormat.Jpeg) ||
                replace.name.substringAfterLast('.').lowercase() !in setOf("png", "jpg", "jpeg"))
                throw ImageException("format-change", "Keep the original when changing image format")
            replace.name
        }
        val path = resolve(actualName)
        if (replace == null) SafeImageOutput.create(path, bytes) else SafeImageOutput.replaceExact(path, replace.bytes, bytes)
        return ImageAssetSummary(actualName, bytes.size.toLong(), image.width, image.height,
            Instant.ofEpochMilli(path.getLastModifiedTime().toMillis()).toString())
    }

    fun rename(name: String, nextName: String): ImageAssetSummary {
        val source = resolve(name)
        if (!source.exists()) throw ImageException("missing", "File not found")
        val sourceExt = source.extension.ifBlank { "png" }
        val requested = sanitize(nextName)
        val targetName = if (requested.contains('.')) requested else "$requested.$sourceExt"
        val target = resolve(targetName)
        if (!matchesFormat(target.extension, BoundedImageInput.inspect(ImageEngine.readFile(source)).format))
            throw ImageException("format-change", "Use conversion rather than changing the image extension")
        if (source == target) return summary(name)
        if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) throw ImageException("exists", "A file with that name already exists")
        Files.move(source, target)
        return summary(targetName)
    }

    fun delete(names: List<String>) {
        names.forEach { Files.deleteIfExists(resolve(it)) }
    }

    fun export(names: List<String>, directory: Path, checkActive: () -> Unit = {}) {
        require(names.size <= ImageEngine.MAX_BATCH)
        require(Files.isDirectory(directory))
        val targets = names.distinct().map { name -> resolve(name) to directory.resolve(sanitize(name)) }
        targets.forEach { (_, target) ->
            if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) throw java.nio.file.FileAlreadyExistsException(target.toString())
        }
        targets.forEach { (source, target) -> checkActive(); val bytes = ImageEngine.readFile(source); checkActive(); SafeImageOutput.create(target, bytes) }
    }

    fun pathFor(name: String): Path = resolve(name)

    private fun summary(name: String): ImageAssetSummary {
        val path = resolve(name)
        val bytes = ImageEngine.readFile(path)
        val image = BoundedImageInput.inspect(bytes)
        val swap = ImageOrientation.jpegOrientation(bytes) in 5..8
        return ImageAssetSummary(
            name = sanitize(name),
            size = path.fileSize(),
            width = if (swap) image.height else image.width,
            height = if (swap) image.width else image.height,
            modifiedTime = Instant.ofEpochMilli(path.getLastModifiedTime().toMillis()).toString()
        )
    }

    private fun uniqueName(requested: String): String {
        val safe = sanitize(requested)
        val dot = safe.lastIndexOf('.')
        val base = if (dot > 0) safe.substring(0, dot) else safe
        val ext = if (dot > 0) safe.substring(dot) else ".png"
        var candidate = safe
        var index = 2
        while (Files.exists(resolve(candidate), LinkOption.NOFOLLOW_LINKS)) {
            candidate = "${base.take((160 - ext.length - index.toString().length - 1).coerceAtLeast(1))}-$index$ext"
            index += 1
        }
        return candidate
    }

    private fun resolve(name: String): Path {
        ensureRoot()
        val safe = sanitize(name)
        if(safe!=name)throw ImageException("invalid-name","Image name must exactly identify a library entry")
        val base = root.toAbsolutePath().normalize()
        val path = base.resolve(safe).normalize()
        if (path.parent != base || Files.isSymbolicLink(path)) throw ImageException("invalid-name", "Invalid image name")
        return path
    }

    @Synchronized private fun ensureRoot() {
        // Resolve the chosen data directory once, then refuse a remounted/replaced ancestor.
        if(rootIdentity==null)Files.createDirectories(root)
        val attributes=Files.readAttributes(root,java.nio.file.attribute.BasicFileAttributes::class.java,LinkOption.NOFOLLOW_LINKS)
        if(!attributes.isDirectory || attributes.isSymbolicLink)throw ImageException("invalid-name","Invalid image library directory")
        val identity=root.toRealPath() to attributes.fileKey()
        if(rootIdentity!=null&&rootIdentity!=identity)throw ImageException("changed","Image library directory changed")
        rootIdentity=identity
    }

    companion object {
        private const val MAX_ASSETS=2000
        private val extensions = setOf("png", "jpg", "jpeg", "gif", "bmp", "webp")
        private val allowed = Regex("[^a-zA-Z0-9._\\-\\u4e00-\\u9fff\\u3040-\\u30ff]")

        fun supported(extension: String): Boolean = extension.lowercase() in extensions
        private fun matchesFormat(extension: String, format: String): Boolean =
            if (extension.lowercase() in setOf("jpg", "jpeg")) format.lowercase() in setOf("jpg", "jpeg")
            else extension.equals(format, ignoreCase = true)

        fun sanitize(value: String): String {
            val name = value.substringAfterLast('/').substringAfterLast('\\').trim().replace(allowed, "_").take(160)
            if (name.isEmpty() || name == "." || name == "..") throw ImageException("invalid-name", "Invalid image name")
            val extension = name.substringAfterLast('.', missingDelimiterValue = "").lowercase()
            if (extension.isNotEmpty() && extension !in extensions) throw ImageException("unsupported", "Unsupported image format")
            return name
        }
    }
}
