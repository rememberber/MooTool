package com.rememberber.mootool.next.compose.domain

import java.io.File
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.StandardOpenOption
import java.nio.channels.FileChannel

/** F03 格式化：引擎调用、另存默认名与 UI 守卫（对齐 `ReformatScreen`）。 */
object ReformatWiringPresentation {
    fun canRunFormat(busy: Boolean, inputNotBlank: Boolean): Boolean = !busy && inputNotBlank

    /** 对齐 `ReformatScreen` 格式化钮（Electron `disabled={busy || !input.trim()}`）。 */
    fun formatActionEnabled(busy: Boolean, inputNotBlank: Boolean): Boolean = canRunFormat(busy, inputNotBlank)

    /** 对齐 `ReformatScreen` 复制结果：当前 Tab 无输出时禁用。 */
    fun copyResultActionEnabled(output: String): Boolean = output.isNotBlank()

    /** 对齐 `ReformatScreen` 另存结果：当前 Tab 无输出时禁用。 */
    fun saveResultActionEnabled(output: String): Boolean = output.isNotBlank()

    sealed interface FormatRunOutcome {
        data class Success(val output: String) : FormatRunOutcome
        data class Failure(val error: Throwable) : FormatRunOutcome
    }

    data class FormatErrorMessage(val key: String, val params: Map<String, String> = emptyMap())

    fun runFormat(input: String, type: ReformatType, indent: Int): FormatRunOutcome =
        runCatching { ReformatEngine.format(input, type, indent) }.fold(
            onSuccess = { FormatRunOutcome.Success(it) },
            onFailure = { FormatRunOutcome.Failure(it) },
        )

    fun shouldToastFormatFailure(error: Throwable): Boolean = true

    fun shouldToastIoFailure(error: Throwable): Boolean = true

    fun formatErrorMessage(error: Throwable): FormatErrorMessage {
        val reformat = error as? ReformatException
        return if (reformat != null && reformat.line >= 1) {
            FormatErrorMessage(
                "reformat.error.located",
                mapOf(
                    "line" to reformat.line.toString(),
                    "column" to reformat.column.coerceAtLeast(0).toString(),
                    "message" to (reformat.message ?: ""),
                ),
            )
        } else {
            FormatErrorMessage("reformat.error.generic", mapOf("message" to (error.message ?: "")))
        }
    }

    fun defaultSaveFileName(sourceFileName: String, type: ReformatType): String {
        val extension =
            when (type) {
                ReformatType.Nginx -> "conf"
                ReformatType.Java -> "java"
                ReformatType.Xml -> "xml"
                ReformatType.Html -> "html"
            }
        val base = sourceFileName.replace(Regex("\\.[^.]+$"), "").ifEmpty { "formatted" }
        return "$base.$extension"
    }

    sealed interface ReadSourceOutcome {
        data class Success(
            val fileName: String,
            val content: String,
            val inferredType: ReformatType?,
        ) : ReadSourceOutcome

        data class Failure(val error: Throwable) : ReadSourceOutcome
    }

    private const val MAX_INPUT_BYTES = 4 * ReformatEngine.MAX_INPUT_CHARS

    fun runReadSourceFile(file: File): ReadSourceOutcome =
        runCatching {
            val path = file.toPath()
            require(Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) { "A regular UTF-8 file is required" }
            val bytes = Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS).use { it.readNBytes(MAX_INPUT_BYTES + 1) }
            require(bytes.size <= MAX_INPUT_BYTES) { "File exceeds $MAX_INPUT_BYTES bytes" }
            val content = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString().removePrefix("\uFEFF")
            require(content.length <= ReformatEngine.MAX_INPUT_CHARS) { "Input exceeds ${ReformatEngine.MAX_INPUT_CHARS} characters" }
            ReadSourceOutcome.Success(
                fileName = file.name,
                content = content,
                inferredType = inferTypeFromFileName(file.name),
            )
        }.getOrElse { ReadSourceOutcome.Failure(it) }

    fun inferTypeFromFileName(fileName: String): ReformatType? {
        val ext = fileName.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "conf", "nginx" -> ReformatType.Nginx
            "java" -> ReformatType.Java
            "xml", "xsd", "svg" -> ReformatType.Xml
            "html", "htm" -> ReformatType.Html
            else -> null
        }
    }

    sealed interface WriteResultOutcome {
        data object Success : WriteResultOutcome
        data class Failure(val error: Throwable) : WriteResultOutcome
    }

    fun runWriteResult(file: File, content: String): WriteResultOutcome =
        runCatching {
            require(content.length <= ReformatEngine.MAX_OUTPUT_CHARS) { "Result exceeds safe size limit" }
            val requested = file.toPath().toAbsolutePath().normalize()
            val parent = requested.parent.toRealPath()
            val target = parent.resolve(requested.fileName)
            require(!Files.exists(target, LinkOption.NOFOLLOW_LINKS)) { "Destination exists; choose a new filename" }
            val staged = Files.createTempFile(parent, ".mootool-format-", ".tmp")
            try {
                val bytes = StandardCharsets.UTF_8.newEncoder().encode(java.nio.CharBuffer.wrap(content))
                FileChannel.open(staged, StandardOpenOption.WRITE).use { channel ->
                    while (bytes.hasRemaining()) channel.write(bytes)
                    channel.force(true)
                }
                // Atomic, exclusive publication; never overwrite a source, symlink or raced destination.
                Files.createLink(target, staged)
            } finally {
                Files.deleteIfExists(staged)
            }
        }.fold(
            onSuccess = { WriteResultOutcome.Success },
            onFailure = { WriteResultOutcome.Failure(it) },
        )
}
