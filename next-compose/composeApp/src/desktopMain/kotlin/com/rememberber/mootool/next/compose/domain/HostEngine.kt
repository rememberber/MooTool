package com.rememberber.mootool.next.compose.domain

import com.rememberber.mootool.next.compose.app.AppDirectories
import java.io.IOException
import java.nio.charset.StandardCharsets
import java.nio.file.AccessDeniedException
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Base64
import java.util.Locale
import kotlin.io.path.createDirectories
import kotlin.io.path.exists
import kotlin.io.path.isRegularFile
import kotlin.io.path.isWritable
import kotlin.io.path.readText

enum class HostErrorCode { INVALID, EMPTY, CONFLICT, PERMISSION, COMMAND_FAILED, MISSING }

class HostException(val code: HostErrorCode, message: String) : Exception(message)

data class SystemHostsFile(
    val path: String,
    val content: String,
    val writable: Boolean,
    val fingerprint: String,
    val fileFingerprint: String? = null
)

data class HostApplyResult(
    val system: SystemHostsFile,
    val backupPath: String?,
    val diff: String,
    val dnsFlushed: Boolean
)

data class HostApplyConfig(
    val systemPath: Path,
    val backupDir: Path,
    val allowElevation: Boolean = true,
    val flushDns: Boolean = true,
    val osFamily: OsFamily = detectOsFamily()
) {
    companion object {
        fun production(directories: AppDirectories): HostApplyConfig {
            val os = detectOsFamily()
            return HostApplyConfig(
                systemPath = defaultHostsPath(os),
                backupDir = directories.backups.resolve("hosts"),
                allowElevation = false,
                osFamily = os
            )
        }

        fun defaultHostsPath(os: OsFamily = detectOsFamily()): Path = when (os) {
            OsFamily.Windows -> {
                val root = System.getenv("SystemRoot")?.trim()?.ifBlank { null } ?: "C:\\Windows"
                Path.of(root, "System32", "drivers", "etc", "hosts")
            }
            OsFamily.Mac, OsFamily.Linux -> Path.of("/etc/hosts")
        }
    }
}

object HostEngine {
    const val MAX_BYTES = 2 * 1024 * 1024
    const val DEFAULT_TEMPLATE = "# MooTool Next Compose hosts profile\n127.0.0.1 localhost\n::1 localhost\n"
    private val stamp = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").withZone(ZoneOffset.UTC)
    private val ipv4 = Regex("""^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$""")
    private val ipv6 = Regex("""^[0-9A-Fa-f:.]+(?:%[A-Za-z0-9._~-]+)?$""")

    fun normalize(content: String): String {
        if (content.length > MAX_BYTES || content.contains('\u0000')) {
            throw HostException(HostErrorCode.INVALID, "Invalid hosts content")
        }
        val unix = content.replace("\r\n", "\n").replace("\r", "\n").replace(Regex("\n*$"), "")
        return "$unix\n"
    }

    fun validate(content: String): String {
        val normalized = normalize(content)
        var entries = 0
        normalized.lineSequence().forEachIndexed { index, raw ->
            val line = raw.trim()
            if (line.isEmpty() || line.startsWith("#")) return@forEachIndexed
            val body = line.substringBefore("#").trim()
            val parts = body.split(Regex("""\s+""")).filter { it.isNotEmpty() }
            if (parts.size < 2 || !isAddress(parts[0]) || parts.drop(1).any { it.contains('\u0000') }) {
                throw HostException(HostErrorCode.INVALID, "Invalid hosts entry at line ${index + 1}")
            }
            entries += 1
        }
        if (entries == 0) {
            throw HostException(HostErrorCode.EMPTY, "Hosts content is empty")
        }
        return normalized
    }

    fun fingerprint(content: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(content.toByteArray(StandardCharsets.UTF_8))
        return digest.joinToString("") { byte -> "%02x".format(byte) }
    }

    fun previewDiff(before: String, after: String, path: String, normalizeAfter:Boolean=true): String {
        val normalizedAfter = if(normalizeAfter) normalize(after) else after
        val unified = DiffEngine.compare(before, normalizedAfter, false).unified
        return buildString {
            appendLine(path)
            append(unified.ifBlank { "(no textual difference)" })
        }.trimEnd()
    }

    fun readSystem(config: HostApplyConfig): SystemHostsFile {
        val reviewed=ReviewedLocalFile.read(config.systemPath,MAX_BYTES)
        val content = reviewed.text
        val writable = when {
            config.systemPath.exists() -> config.systemPath.isWritable()
            else -> config.systemPath.parent?.isWritable() == true
        }
        return SystemHostsFile(
            path = config.systemPath.toString(),
            content = content,
            writable = writable,
            fingerprint = fingerprint(content),
            fileFingerprint = reviewed.fingerprint
        )
    }

    fun apply(
        config: HostApplyConfig,
        content: String,
        expectedFingerprint: String?,
        validateEntries: Boolean = true
    ): HostApplyResult {
        val normalized = if (validateEntries) validate(content) else content.also{if(it.toByteArray(Charsets.UTF_8).size>MAX_BYTES||it.contains('\u0000'))throw HostException(HostErrorCode.INVALID,"Invalid backup")}
        if (normalized.trim().isEmpty()) {
            throw HostException(HostErrorCode.EMPTY, "Hosts content is empty")
        }
        val current=ReviewedLocalFile.read(config.systemPath,MAX_BYTES)
        val before=current.text
        if (expectedFingerprint == null || expectedFingerprint != fingerprint(before) && expectedFingerprint != current.fingerprint) {
            throw HostException(HostErrorCode.CONFLICT, "System hosts changed since last read")
        }
        val diff = previewDiff(before, normalized, config.systemPath.toString(),normalizeAfter=validateEntries)
        if (before == normalized) {
            return HostApplyResult(readSystem(config), null, diff, dnsFlushed = false)
        }
        val backup = if(current.exists) ReviewedLocalFile.backup(config.backupDir,"hosts-${stamp.format(Instant.now())}-${java.util.UUID.randomUUID()}.bak",before).toString() else null
        try{ReviewedLocalFile.replace(config.systemPath,current,normalized,MAX_BYTES,false)}catch(e:ReviewedLocalFile.Conflict){throw HostException(HostErrorCode.CONFLICT,"System hosts changed since last read")}catch(e:Exception){throw HostException(classifyIo(e),"Hosts write failed")}
        val flushed = if (config.flushDns) flushDns(config) else false
        return HostApplyResult(readSystem(config), backup, diff, flushed)
    }

    fun readBackup(config:HostApplyConfig,backupPath:String):String {
        val backup = Path.of(backupPath)
        if (!Files.isRegularFile(backup,java.nio.file.LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(backup) || !backup.toRealPath().startsWith(config.backupDir.toRealPath())) {
            throw HostException(HostErrorCode.MISSING, "Backup not found: $backupPath")
        }
        return readFileOrEmpty(backup)
    }

    fun restore(config:HostApplyConfig,backupPath:String,expectedFingerprint:String?):HostApplyResult =
        apply(config,readBackup(config,backupPath),expectedFingerprint,validateEntries=false)

    fun copyName(name: String, suffix: String = " copy"): String {
        val base = name.trim().ifBlank { "hosts" }
        return "$base$suffix"
    }

    private fun flushDns(config: HostApplyConfig): Boolean {
        val command = when (config.osFamily) {
            OsFamily.Mac -> listOf("/usr/bin/dscacheutil", "-flushcache")
            OsFamily.Windows -> listOf("ipconfig", "/flushdns")
            OsFamily.Linux -> listOf("resolvectl", "flush-caches")
        }
        return runCatching {
            runCommand(command, 15_000)
            true
        }.getOrDefault(false)
    }

    private fun readFileOrEmpty(path: Path): String {
        if (!Files.exists(path,java.nio.file.LinkOption.NOFOLLOW_LINKS)) return ""
        if (!Files.isRegularFile(path,java.nio.file.LinkOption.NOFOLLOW_LINKS)||Files.isSymbolicLink(path)||Files.size(path)>MAX_BYTES)throw HostException(HostErrorCode.INVALID,"Invalid hosts file")
        val bytes=Files.newInputStream(path,java.nio.file.LinkOption.NOFOLLOW_LINKS).use{it.readNBytes(MAX_BYTES+1)}
        if(bytes.size>MAX_BYTES)throw HostException(HostErrorCode.INVALID,"Hosts file too large")
        return StandardCharsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes)).toString()
    }

    private fun isAddress(value: String): Boolean {
        val v4 = ipv4.matchEntire(value)
        if (v4 != null) return v4.groupValues.drop(1).all { it.toInt() in 0..255 }
        return value.contains(':') && ipv6.matches(value)
    }

    private fun runCommand(command: List<String>, timeoutMs: Long): String {
        return try {
            val result=BoundedSystemCommand.run(command,timeoutMs)
            if(result.exit!=0){
                val message=result.stderr.ifBlank{result.stdout}.ifBlank{"Command failed"}
                throw HostException(classifyIo(IOException(message)),message.take(2048).trim())
            }
            result.stdout
        } catch (error: HostException) {
            throw error
        } catch (error: IOException) {
            throw HostException(classifyIo(error), error.message ?: command.first())
        }
    }

    private fun isPermission(error: Throwable): Boolean = classifyIo(error) == HostErrorCode.PERMISSION

    private fun classifyIo(error: Throwable): HostErrorCode {
        if (error is AccessDeniedException) return HostErrorCode.PERMISSION
        val message = (error.message.orEmpty() + " " + error.javaClass.simpleName).lowercase()
        return when {
            "permission" in message || "access" in message || "eacces" in message ||
                "eperm" in message || "error=13" in message -> HostErrorCode.PERMISSION
            else -> HostErrorCode.COMMAND_FAILED
        }
    }

    /** Host 方案列表过滤：profile id 用 ROOT；名称/正文用默认 locale（对齐命令盘 ToolRegistry 语义）。 */
    fun matchesProfileSearch(
        name: String,
        profileId: String,
        content: String,
        query: String,
        includeContent: Boolean,
    ): Boolean {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) return true
        val rootNeedle = trimmed.lowercase(Locale.ROOT)
        val localeNeedle = trimmed.lowercase(Locale.getDefault())
        if (profileId.lowercase(Locale.ROOT).contains(rootNeedle)) return true
        if (name.lowercase(Locale.getDefault()).contains(localeNeedle)) return true
        if (includeContent && content.contains(trimmed, ignoreCase = true)) return true
        return false
    }

    private fun appleScriptString(value: String): String =
        "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

    private fun psQuote(value: String): String = value.replace("'", "''")
}
