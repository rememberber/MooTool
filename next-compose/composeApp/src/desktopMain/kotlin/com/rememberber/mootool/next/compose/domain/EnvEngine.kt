package com.rememberber.mootool.next.compose.domain

import com.rememberber.mootool.next.compose.app.AppDirectories
import com.rememberber.mootool.next.compose.app.ProductIdentity
import java.io.IOException
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Base64
import kotlin.io.path.createDirectories
import kotlin.io.path.exists
import kotlin.io.path.isRegularFile
import kotlin.io.path.readText
import kotlin.io.path.writeText

enum class EnvTab { Environment, Runtime }

enum class EnvDisplayScope { User, System, Process }

enum class EnvPersistScope { User, System }

enum class EnvErrorCode { INVALID_NAME, INVALID_VALUE, PERMISSION, COMMAND_FAILED, UNSUPPORTED, CONFLICT }

data class EnvEntry(val key: String, val value: String, val registryType: Int? = null)

data class EnvSnapshot(
    val process: List<EnvEntry>,
    val runtime: List<EnvEntry>,
    val user: List<EnvEntry>,
    val system: List<EnvEntry>,
    val userFile: String,
    val systemFile: String,
    val shellProfile: String,
    val userFingerprint: String? = null,
    val systemFingerprint: String? = null
)

data class EnvWriteResult(
    val snapshot: EnvSnapshot,
    val backupPath: String?,
    val diff: String
)

data class EnvStoreConfig(
    val userFile: Path,
    val systemFile: Path,
    val backupDir: Path,
    val shellProfile: Path,
    val installShellHook: Boolean = true,
    val allowElevation: Boolean = true,
    val applyLaunchctl: Boolean = true,
    val osFamily: OsFamily = detectOsFamily()
) {
    companion object {
        fun production(directories: AppDirectories): EnvStoreConfig {
            val home = Path.of(System.getProperty("user.home"))
            val os = detectOsFamily()
            return EnvStoreConfig(
                userFile = directories.dataRoot.resolve("environment"),
                systemFile = when (os) {
                    OsFamily.Windows -> Path.of("")
                    OsFamily.Mac -> Path.of("/etc/zshenv")
                    OsFamily.Linux -> Path.of("/etc/environment")
                },
                backupDir = directories.backups.resolve("environment"),
                shellProfile = when (os) {
                    OsFamily.Mac -> home.resolve(".zshenv")
                    OsFamily.Linux -> home.resolve(".profile")
                    OsFamily.Windows -> home.resolve(".unused-compose-env-profile")
                },
                installShellHook = false,
                allowElevation = false,
                applyLaunchctl = false,
                osFamily = os
            )
        }
    }
}

class EnvException(val code: EnvErrorCode, message: String) : Exception(message)

enum class OsFamily { Windows, Mac, Linux }

fun detectOsFamily(): OsFamily {
    val name = System.getProperty("os.name").orEmpty().lowercase()
    return when {
        name.contains("win") -> OsFamily.Windows
        name.contains("mac") || name.contains("darwin") -> OsFamily.Mac
        else -> OsFamily.Linux
    }
}

/** 导出文本分区标题（对齐 Electron `VariablesTool` `formatEnvironment`）。 */
object EnvExportSections {
    const val USER = "------------Persistent user environment---------------"
    const val SYSTEM = "------------Persistent system environment---------------"
    const val PROCESS = "------------Current process environment---------------"
    const val RUNTIME_COMPOSE = "------------Compose runtime---------------"
}

object EnvEngine {
    const val SHELL_HOOK_BEGIN = "# >>> MooTool Next Compose environment >>>"
    const val SHELL_HOOK_END = "# <<< MooTool Next Compose environment <<<"
    private val assignment = Regex("""^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$""")
    private val namePattern = Regex("""^[A-Za-z_][A-Za-z0-9_]*$""")
    private val stamp = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").withZone(ZoneOffset.UTC)

    fun parseContent(content: String): List<EnvEntry> {
        val values = linkedMapOf<String, String>()
        for (line in content.split('\n', '\r')) {
            val match = assignment.matchEntire(line) ?: continue
            values[match.groupValues[1]] = unquote(match.groupValues[2].trim())
        }
        return values.entries.map { EnvEntry(it.key, it.value) }.sortedBy { it.key.lowercase() }
    }

    fun updateContent(content: String, key: String, value: String?, shellExport: Boolean): String {
        validateName(key)
        if (value != null) validateValue(value)
        val replacement = value?.let { serialize(key, it, shellExport) }
        val lines = content.split('\n').map { it.trimEnd('\r') }
        val result = mutableListOf<String>()
        var replaced = false
        for (line in lines) {
            val match = assignment.matchEntire(line)
            if (match?.groupValues?.get(1) == key) {
                if (!replaced && replacement != null) {
                    result.add(replacement)
                    replaced = true
                }
                continue
            }
            result.add(line)
        }
        while (result.isNotEmpty() && result.last().isEmpty()) result.removeAt(result.lastIndex)
        if (replacement != null && !replaced) result.add(replacement)
        return if (result.isEmpty()) "" else result.joinToString("\n", postfix = "\n")
    }

    fun validateName(key: String) {
        if (!namePattern.matches(key)) throw EnvException(EnvErrorCode.INVALID_NAME, "Invalid environment variable name")
    }

    fun validateValue(value: String) {
        if (value.length > 65_535 || value.any { it == '\u0000' || it == '\r' || it == '\n' }) {
            throw EnvException(EnvErrorCode.INVALID_VALUE, "Invalid environment variable value")
        }
    }

    fun snapshot(config: EnvStoreConfig): EnvSnapshot {
        val process = System.getenv().entries
            .map { EnvEntry(it.key, it.value ?: "") }
            .sortedBy { it.key.lowercase() }
        val userFile=if(config.osFamily!=OsFamily.Windows) ReviewedLocalFile.read(config.userFile,MAX_FILE) else null
        val systemFile=if(config.osFamily!=OsFamily.Windows) ReviewedLocalFile.read(config.systemFile,MAX_FILE) else null
        val user=userFile?.let{parseContent(it.text)}?:WindowsEnvironment.read(EnvPersistScope.User)
        val system=systemFile?.let{parseContent(it.text)}?:WindowsEnvironment.read(EnvPersistScope.System)
        return EnvSnapshot(
            process = process,
            runtime = runtimeEntries(),
            user = user,
            system = system,
            userFile = if(userFile==null) WindowsEnvironment.label(EnvPersistScope.User) else userFile.path.toString(),
            systemFile = if(systemFile==null) WindowsEnvironment.label(EnvPersistScope.System) else systemFile.path.toString(),
            shellProfile = config.shellProfile.toString(),
            userFingerprint = userFile?.fingerprint?:WindowsEnvironment.fingerprint(user),
            systemFingerprint = systemFile?.fingerprint?:WindowsEnvironment.fingerprint(system)
        )
    }

    fun previewDiff(snapshot: EnvSnapshot, scope: EnvPersistScope, key: String, value: String?, reveal: Boolean = true): String {
        val current = when (scope) {
            EnvPersistScope.User -> snapshot.user
            EnvPersistScope.System -> snapshot.system
        }.firstOrNull { it.key == key }?.value
        val file = if (scope == EnvPersistScope.User) snapshot.userFile else snapshot.systemFile
        return buildString {
            appendLine(if (scope == EnvPersistScope.User) "user" else "system")
            appendLine(file)
            appendLine("$key: ${current?.let{if(reveal)it else "[redacted]"} ?: "(absent)"}")
            appendLine("→ ${value?.let{if(reveal)it else "[redacted]"} ?: "(delete)"}")
        }.trimEnd()
    }

    fun set(config: EnvStoreConfig, scope: EnvPersistScope, key: String, value: String, reviewed: EnvSnapshot? = null): EnvWriteResult =
        write(config, scope, key, value, reviewed)

    fun delete(config: EnvStoreConfig, scope: EnvPersistScope, key: String, reviewed: EnvSnapshot? = null): EnvWriteResult =
        write(config, scope, key, null, reviewed)

    fun formatExport(snapshot: EnvSnapshot, reveal: Boolean = true): String = buildString {
        appendLine(EnvExportSections.USER)
        snapshot.user.forEach { appendLine("${it.key}=${if(reveal)it.value else "[redacted]"}") }
        appendLine()
        appendLine(EnvExportSections.SYSTEM)
        snapshot.system.forEach { appendLine("${it.key}=${if(reveal)it.value else "[redacted]"}") }
        appendLine()
        appendLine(EnvExportSections.PROCESS)
        snapshot.process.forEach { appendLine("${it.key}=${if(reveal)it.value else "[redacted]"}") }
        appendLine()
        appendLine(EnvExportSections.RUNTIME_COMPOSE)
        snapshot.runtime.forEach { appendLine("${it.key}=${if(reveal)it.value else "[redacted]"}") }
    }

    private const val MAX_FILE=2*1024*1024
    private fun write(config: EnvStoreConfig, scope: EnvPersistScope, key: String, value: String?, reviewed: EnvSnapshot?): EnvWriteResult {
        validateName(key);if(value!=null)validateValue(value)
        try{
            val before=snapshot(config)
            val expected=reviewed?:before
            val expectedHash=if(scope==EnvPersistScope.User)expected.userFingerprint else expected.systemFingerprint
            val currentHash=if(scope==EnvPersistScope.User)before.userFingerprint else before.systemFingerprint
            val expectedPath=if(scope==EnvPersistScope.User)expected.userFile else expected.systemFile
            val currentPath=if(scope==EnvPersistScope.User)before.userFile else before.systemFile
            if(expectedHash==null||expectedHash!=currentHash||expectedPath!=currentPath)throw EnvException(EnvErrorCode.CONFLICT,"Reviewed scope changed")
            val diff=previewDiff(before,scope,key,value,reveal=false)
            if(config.osFamily==OsFamily.Windows){
                val rows=if(scope==EnvPersistScope.User)before.user else before.system
                val backup=WindowsEnvironment.write(config,scope,key,value,rows)
                return EnvWriteResult(snapshot(config),backup?.toString(),diff)
            }
            val destination=if(scope==EnvPersistScope.User)config.userFile else config.systemFile
            val current=ReviewedLocalFile.read(destination,MAX_FILE)
            if(current.fingerprint!=expectedHash||current.path.toString()!=expectedPath)throw ReviewedLocalFile.Conflict()
            val shellExport=scope==EnvPersistScope.User||config.osFamily==OsFamily.Mac
            val content=updateContent(current.text,key,value,shellExport)
            if(content==current.text)return EnvWriteResult(before,null,diff)
            val backup=if(current.exists)ReviewedLocalFile.backup(config.backupDir,"environment-${scope.name.lowercase()}-${stamp.format(Instant.now())}-${java.util.UUID.randomUUID()}.bak",current.text) else null
            ReviewedLocalFile.replace(destination,current,content,MAX_FILE,scope==EnvPersistScope.User)
            // Test-injected legacy opt-in only. Production never edits shell startup or launchctl.
            if(scope==EnvPersistScope.User&&config.installShellHook)ensureShellHook(config)
            return EnvWriteResult(snapshot(config),backup?.toString(),diff)
        }catch(e:ReviewedLocalFile.Conflict){throw EnvException(EnvErrorCode.CONFLICT,"Reviewed scope changed")}
        catch(e:EnvException){throw e}
        catch(e:IOException){throw EnvException(classifyIo(e),"File operation failed")}
    }

    private fun runtimeEntries(): List<EnvEntry> {
        val keys = listOf(
            "java.version", "java.vendor", "java.home", "java.vm.name", "java.vm.version",
            "os.name", "os.arch", "os.version", "user.dir", "user.home", "user.language",
            "user.timezone", "file.encoding", "native.encoding"
        )
        val fromSystem = keys.mapNotNull { key ->
            System.getProperty(key)?.let { EnvEntry(key, it) }
        }
        val product = listOf(
            EnvEntry("mootool.product", ProductIdentity.DISPLAY_NAME),
            EnvEntry("mootool.version", ProductIdentity.VERSION),
            EnvEntry("mootool.id", ProductIdentity.PRODUCT_ID)
        )
        return (product + fromSystem).sortedBy { it.key.lowercase() }
    }

    private fun ensureShellHook(config:EnvStoreConfig){
        val profile=config.shellProfile
        val snapshot=ReviewedLocalFile.read(profile,MAX_FILE)
        if(snapshot.text.contains(SHELL_HOOK_BEGIN))return
        if(snapshot.exists)ReviewedLocalFile.backup(config.backupDir,"shell-profile-${java.util.UUID.randomUUID()}.bak",snapshot.text)
        val quoted=shellQuote(config.userFile.toString())
        val block="$SHELL_HOOK_BEGIN\n[ -f $quoted ] && . $quoted\n$SHELL_HOOK_END\n"
        val separator=if(snapshot.text.isEmpty()||snapshot.text.endsWith("\n"))"" else "\n"
        ReviewedLocalFile.replace(profile,snapshot,snapshot.text+separator+block,MAX_FILE,true)
    }

    private fun classifyIo(error: Throwable): EnvErrorCode {
        val message = (error.message.orEmpty() + " " + error.javaClass.simpleName).lowercase()
        return when {
            "permission" in message || "access" in message || "eacces" in message || "eperm" in message || "error=13" in message ->
                EnvErrorCode.PERMISSION
            "enoent" in message || "error=2" in message || "no such file" in message -> EnvErrorCode.COMMAND_FAILED
            else -> EnvErrorCode.COMMAND_FAILED
        }
    }

    internal fun serialize(key: String, value: String, shellExport: Boolean): String {
        return if (shellExport) {
            "export $key='${value.replace("'", "'\\''")}'"
        } else {
            "${key}=\"${value.replace("\\", "\\\\").replace("\"", "\\\"")}\""
        }
    }

    internal fun unquote(value: String): String {
        if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
            return value.substring(1, value.lastIndex).replace("'\\''", "'")
        }
        if (value.length >= 2 && value.startsWith("\"") && value.endsWith("\"")) {
            return value.substring(1, value.lastIndex).replace("\\\"", "\"").replace("\\\\", "\\")
        }
        return value
    }

    internal fun shellQuote(value: String): String = "'" + value.replace("'", "'\\''") + "'"

    private fun appleScriptString(value: String): String =
        "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"") + "\""

    private fun psQuote(value: String): String = value.replace("'", "''")
}
