package com.rememberber.mootool.next.compose.storage

import com.rememberber.mootool.next.compose.app.ProductIdentity
import java.io.InputStream
import java.io.OutputStream
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.security.MessageDigest
import java.text.Normalizer
import java.time.Instant
import java.util.Locale
import java.util.zip.ZipEntry
import java.util.zip.ZipFile

/** Exact, bounded archive inventory shared by preview and extraction. Never expands links. */
internal object BackupArchivePolicy {
    const val MAX_FILES = 10_000
    const val MAX_MANIFEST = 4 * 1024 * 1024
    const val MAX_FILE = 256L * 1024 * 1024
    const val MAX_TOTAL = 2L * 1024 * 1024 * 1024
    private val reserved = Regex("(?i)^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\\..*)?$")
    private val hash = Regex("^[0-9a-f]{64}$")
    private val configFiles = setOf("config/${ProductIdentity.SETTINGS_FILE}", "config/bootstrap.json")

    fun invalid(message: String): Nothing = throw BackupException(BackupErrorCode.INVALID_ARCHIVE, message)
    fun escaped(message: String): Nothing = throw BackupException(BackupErrorCode.PATH_ESCAPE, message)

    fun canonical(name: String): String {
        if (name.isEmpty() || name.length > 1024 || name.startsWith('/') || name.contains('\\') ||
            name.any { it.code < 32 || it.code == 127 || it in ":*?\"<>|" }) escaped("Unsafe backup path")
        val parts = name.split('/')
        if (parts.any { it.isEmpty() || it == "." || it == ".." || it.endsWith('.') || it.endsWith(' ') || reserved.matches(it) })
            escaped("Unsafe backup path")
        return name
    }

    fun aliases(name: String) = Normalizer.normalize(name, Normalizer.Form.NFC).lowercase(Locale.ROOT)

    fun allowed(name: String) {
        canonical(name)
        if (name == BackupEngine.MANIFEST_NAME || name in configFiles) return
        if (!name.startsWith("data/")) invalid("Unknown backup path")
        val relative = name.substringAfter('/')
        if (aliases(relative.substringBefore('/')) in setOf("backups", "cache", "instance.lock", ProfileLease.DATA_LOCK) || relative.split('/').any { aliases(it) in setOf(".git", ".git-credentials") } ||
            aliases(relative) in setOf("${ProductIdentity.DATABASE_NAME}-wal", "${ProductIdentity.DATABASE_NAME}-shm", "${ProductIdentity.DATABASE_NAME}-journal"))
            invalid("Backup contains transient database/cache files")
    }

    fun verifyNames(names: List<String>) {
        if (names.size > MAX_FILES + 1) invalid("Too many backup files")
        val table = HashMap<String, String>()
        for (name in names) {
            allowed(name)
            if (table.put(aliases(name), name) != null) invalid("Duplicate or alias backup path")
        }
        val directories = HashMap<String, String>()
        for (name in names) {
            var prefix = name.substringBeforeLast('/', "")
            while (prefix.isNotEmpty()) {
                val alias = aliases(prefix)
                if (alias in table) invalid("Conflicting file and directory")
                val prior = directories.putIfAbsent(alias, prefix)
                if (prior != null && prior != prefix) invalid("Aliased backup directory")
                prefix = prefix.substringBeforeLast('/', "")
            }
        }
    }

    fun entries(zip: ZipFile): List<ZipEntry> {
        if (zip.size() !in 1..(MAX_FILES + 1)) invalid("Invalid backup entry count")
        val all = zip.entries().toList()
        verifyNames(all.map { it.name })
        if (all.any { it.isDirectory }) invalid("Directory entries are not supported")
        var total = 0L
        for (entry in all) {
            val limit = if (entry.name == BackupEngine.MANIFEST_NAME) MAX_MANIFEST.toLong() else MAX_FILE
            if (entry.size !in 0..limit) invalid("Backup file exceeds size limit")
            if (entry.name != BackupEngine.MANIFEST_NAME) {
                if (entry.size > MAX_TOTAL - total) invalid("Backup exceeds total size limit")
                total += entry.size
            }
        }
        return all
    }

    fun validate(manifest: BackupManifest, entries: List<ZipEntry>) {
        if (manifest.productId != ProductIdentity.PRODUCT_ID)
            throw BackupException(BackupErrorCode.WRONG_PRODUCT, "Backup belongs to another product")
        if (manifest.schemaVersion !in 1..ProductIdentity.SCHEMA_VERSION || manifest.appVersion.length !in 1..64 ||
            runCatching { Instant.parse(manifest.createdAt) }.isFailure) invalid("Unsupported backup metadata")
        val names = manifest.files.map { it.path }
        verifyNames(names + BackupEngine.MANIFEST_NAME)
        if (manifest.files.size > MAX_FILES || manifest.files.any { it.size !in 0..MAX_FILE || !hash.matches(it.sha256) })
            invalid("Invalid backup manifest file record")
        var total = 0L
        for (record in manifest.files) {
            if (record.size > MAX_TOTAL - total) invalid("Backup exceeds total limit")
            total += record.size
        }
        val expected = manifest.files.associate { it.path to it.size }
        val actual = entries.filter { it.name != BackupEngine.MANIFEST_NAME }.associate { it.name to it.size }
        if (expected != actual) invalid("Backup manifest does not match exact archive inventory")
    }

    fun requireArchive(path: Path) {
        if (!Files.isRegularFile(path, NOFOLLOW_LINKS) || Files.size(path) !in 1..(MAX_TOTAL + MAX_MANIFEST + 64L*1024*1024))
            invalid("Backup archive is missing or exceeds byte limit")
    }

    fun copyAndHash(input: InputStream, expected: Long, output: OutputStream? = null): String {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(64 * 1024)
        var total = 0L
        input.use {
            while (true) {
                if (Thread.currentThread().isInterrupted) throw java.io.InterruptedIOException("Backup cancelled")
                val read = it.read(buffer)
                if (read < 0) break
                if (read == 0) continue
                if (read > expected - total) invalid("Backup stream exceeds declared size")
                total += read
                digest.update(buffer, 0, read)
                output?.write(buffer, 0, read)
            }
        }
        if (total != expected) invalid("Backup stream size mismatch")
        return digest.digest().joinToString("") { "%02x".format(it) }
    }
}
