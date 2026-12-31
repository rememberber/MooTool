package com.rememberber.mootool.next.compose.storage

import com.rememberber.mootool.next.compose.app.AppDirectories
import com.rememberber.mootool.next.compose.app.AppPaths
import com.rememberber.mootool.next.compose.model.AppSettings
import com.rememberber.mootool.next.compose.model.ToolId
import com.rememberber.mootool.next.compose.app.ProductIdentity
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.BasicFileAttributes
import java.sql.DriverManager
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream
import kotlin.io.path.createDirectories
import kotlin.io.path.invariantSeparatorsPathString

enum class BackupErrorCode { INVALID_ARCHIVE, WRONG_PRODUCT, HASH_MISMATCH, PATH_ESCAPE, IO }

class BackupException(val code: BackupErrorCode, message: String) : RuntimeException(message)

@Serializable
data class BackupFileEntry(
    val path: String,
    val sha256: String,
    val size: Long
)

@Serializable
data class BackupManifest(
    val productId: String,
    val appVersion: String,
    val schemaVersion: Int,
    val createdAt: String,
    val files: List<BackupFileEntry>
)

data class BackupExportResult(
    val zipPath: Path,
    val manifest: BackupManifest
)

data class BackupRestoreResult(
    val recoveredProfile: Path,
    val restored: List<String>
)

object BackupEngine {
    const val MANIFEST_NAME = "manifest.json"
    private val json = Json { prettyPrint = true; encodeDefaults = true; ignoreUnknownKeys = true }
    private val stamp = DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").withZone(ZoneOffset.UTC)
    private val skippedDataNames = setOf("backups", "cache")

    fun defaultZipName(): String = "MooTool-Next-Compose-backup-${stamp.format(Instant.now())}.zip"

    fun export(directories: AppDirectories, zipPath: Path, database: AppDatabase? = null, quickNoteRoot: Path = directories.quickNoteVault, jsonRoot: Path = directories.jsonVault): BackupExportResult {
        val target = zipPath.toAbsolutePath().normalize()
        if (Files.exists(target, NOFOLLOW_LINKS)) throw BackupException(BackupErrorCode.IO, "Backup already exists")
        checkDestination(directories, target, listOf(quickNoteRoot, jsonRoot))
        val parent = target.parent ?: BackupArchivePolicy.invalid("Backup has no parent")
        require(Files.isDirectory(parent)) { "Select an existing backup folder" }
        val staging = Files.createTempDirectory(parent, ".next-compose-backup-")
        val temporary = staging.resolve("backup.zip")
        try {
            val snapshot = staging.resolve(ProductIdentity.DATABASE_NAME)
            if (database != null) database.backupSnapshot(directories, snapshot)
            else if (Files.isRegularFile(directories.databaseFile, NOFOLLOW_LINKS)) {
                // Offline caller or a different application process: SQLite itself snapshots the source.
                Class.forName("org.sqlite.JDBC")
                DriverManager.getConnection("jdbc:sqlite:${directories.databaseFile.toAbsolutePath().toUri()}?mode=ro").use { c ->
                    c.prepareStatement("VACUUM INTO ?").use { statement ->
                        statement.setString(1, snapshot.toString()); statement.execute()
                    }
                }
            }
            val settings = staging.resolve(ProductIdentity.SETTINGS_FILE)
            if (Files.exists(directories.settingsFile, NOFOLLOW_LINKS)) {
                val safe = readSettings(directories.settingsFile).let {
                    it.copy(network = it.network.copy(proxyUsername = "", proxyPassword = ""),
                        vault = it.vault.copy(gitToken = "", gitUsername = "", gitRemote = ""))
                }
                Files.writeString(settings, json.encodeToString(safe), StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)
            }
            val sources = collectSources(directories, snapshot, settings, quickNoteRoot, jsonRoot)
            BackupArchivePolicy.verifyNames(sources.map { it.zipPath } + MANIFEST_NAME)
            val entries = ArrayList<BackupFileEntry>()
            var total = 0L
            if (Files.getFileStore(staging).supportsFileAttributeView("posix"))
                Files.createFile(temporary, java.nio.file.attribute.PosixFilePermissions.asFileAttribute(java.nio.file.attribute.PosixFilePermissions.fromString("rw-------")))
            else Files.createFile(temporary)
            ZipOutputStream(Files.newOutputStream(temporary, StandardOpenOption.WRITE)).use { zip ->
                for (source in sources) {
                    if (source.size !in 0..BackupArchivePolicy.MAX_FILE || source.size > BackupArchivePolicy.MAX_TOTAL - total)
                        BackupArchivePolicy.invalid("Backup exceeds size limit")
                    total += source.size
                    zip.putNextEntry(ZipEntry(source.zipPath))
                    val digest = BackupArchivePolicy.copyAndHash(Files.newInputStream(source.file, NOFOLLOW_LINKS), source.size, zip)
                    zip.closeEntry()
                    val after = Files.readAttributes(source.file, BasicFileAttributes::class.java, NOFOLLOW_LINKS)
                    if (!after.isRegularFile || after.size() != source.size || after.lastModifiedTime() != source.modified ||
                        after.fileKey() != source.key) BackupArchivePolicy.invalid("Source changed during backup; retry")
                    entries += BackupFileEntry(source.zipPath, digest, source.size)
                }
                val manifest = BackupManifest(ProductIdentity.PRODUCT_ID, ProductIdentity.VERSION, ProductIdentity.SCHEMA_VERSION, Instant.now().toString(), entries)
                val bytes = json.encodeToString(manifest).toByteArray(Charsets.UTF_8)
                if (bytes.size > BackupArchivePolicy.MAX_MANIFEST) BackupArchivePolicy.invalid("Backup manifest exceeds limit")
                zip.putNextEntry(ZipEntry(MANIFEST_NAME)); zip.write(bytes); zip.closeEntry()
            }
            // Publish only a verified complete archive. Exclusive link creation never overwrites an
            // existing destination, even if another process creates it between check and publish.
            val verified = preview(temporary)
            java.nio.channels.FileChannel.open(temporary, StandardOpenOption.WRITE).use { it.force(true) }
            checkDestination(directories, target, listOf(quickNoteRoot, jsonRoot))
            if (Thread.currentThread().isInterrupted) throw java.io.InterruptedIOException("Backup cancelled")
            Files.createLink(target, temporary)
            return BackupExportResult(target, verified)
        } finally {
            // All contents are our private, newly created staging files only.
            Files.deleteIfExists(temporary)
            Files.deleteIfExists(staging.resolve(ProductIdentity.DATABASE_NAME))
            Files.deleteIfExists(staging.resolve(ProductIdentity.SETTINGS_FILE))
            Files.deleteIfExists(staging)
        }
    }

    fun preview(zipPath: Path): BackupManifest = verifyArchive(zipPath, null, null)

    private fun verifyArchive(zipPath: Path, staging: Path?, expected: BackupManifest?): BackupManifest {
        BackupArchivePolicy.requireArchive(zipPath)
        ZipFile(zipPath.toFile()).use { zip ->
            val entries = BackupArchivePolicy.entries(zip)
            val manifestEntry = entries.singleOrNull { it.name == MANIFEST_NAME }
                ?: BackupArchivePolicy.invalid("Backup missing manifest")
            val bytes = java.io.ByteArrayOutputStream()
            BackupArchivePolicy.copyAndHash(zip.getInputStream(manifestEntry), manifestEntry.size, bytes)
            val manifest = runCatching { json.decodeFromString<BackupManifest>(bytes.toString(Charsets.UTF_8)) }
                .getOrElse { BackupArchivePolicy.invalid("Invalid backup manifest") }
            BackupArchivePolicy.validate(manifest, entries)
            if (expected != null && expected != manifest) BackupArchivePolicy.invalid("Backup changed since preview")
            val listed = manifest.files.associateBy { it.path }
            for (entry in entries.filter { it.name != MANIFEST_NAME }) {
                val record = listed.getValue(entry.name)
                val digest = if (staging == null) {
                    BackupArchivePolicy.copyAndHash(zip.getInputStream(entry), record.size)
                } else {
                    val target = staging.resolve(entry.name)
                    target.parent.createDirectories()
                    Files.newOutputStream(target, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE).use { out ->
                        BackupArchivePolicy.copyAndHash(zip.getInputStream(entry), record.size, out)
                    }
                }
                if (digest != record.sha256) throw BackupException(BackupErrorCode.HASH_MISMATCH, "Backup file checksum mismatch")
            }
            return manifest
        }
    }

    /** Recover into a new private profile only; the active profile is never closed or overwritten. */
    fun restore(zipPath: Path, expected: BackupManifest, directories: AppDirectories, destination: Path,
                externalVaults: List<Path> = emptyList()): BackupRestoreResult {
        checkDestination(directories, zipPath)
        val parent = destination.toAbsolutePath().normalize().toRealPath()
        require(Files.isDirectory(parent)) { "Select an existing recovery folder" }
        val unique = "MooTool-Compose-recovered-${stamp.format(Instant.now())}-${java.util.UUID.randomUUID()}"
        val published = parent.resolve(unique)
        checkDestination(directories, published, externalVaults)
        val staging = Files.createTempDirectory(parent, ".next-compose-recovery-")
        try {
            verifyArchive(zipPath, staging, expected)
            val recovered = AppPaths.resolve(staging.toString())
            // Legacy archive metadata is never executed as configuration.
            Files.deleteIfExists(recovered.bootstrapFile)
            ProductMarker.validate(recovered)
            if (Files.exists(recovered.databaseFile, NOFOLLOW_LINKS)) {
                DriverManager.getConnection("jdbc:sqlite:${recovered.databaseFile.toUri()}?mode=ro").use { c ->
                    c.createStatement().use { stmt ->
                        stmt.execute("PRAGMA trusted_schema=OFF")
                        stmt.execute("PRAGMA query_only=ON")
                        stmt.executeQuery("PRAGMA integrity_check").use { rows ->
                            if (!rows.next() || rows.getString(1) != "ok" || rows.next()) BackupArchivePolicy.invalid("Recovered SQLite integrity check failed")
                        }
                        stmt.executeQuery("SELECT MAX(version) FROM schema_migrations").use { rows ->
                            if (!rows.next() || rows.getInt(1) !in 1..2) BackupArchivePolicy.invalid("Unsupported recovered database schema")
                        }
                    }
                }
            }
            val prior = if (Files.exists(recovered.settingsFile, NOFOLLOW_LINKS)) readSettings(recovered.settingsFile) else AppSettings.Default
            // Disable external automation and absolute-path reuse. Keep the archived originals in the
            // user-selected ZIP; no recovered setting points back at the active installation.
            val safe = prior.copy(
                general = prior.general.copy(autoCheckUpdates = false, autoDownloadUpdates = false),
                network = prior.network.copy(proxyEnabled = false, proxyHost = "", proxyPort = "", proxyUsername = "", proxyPassword = ""),
                data = prior.data.copy(directory = ""),
                vault = prior.vault.copy(quickNotePath = "", jsonPath = "", gitRemote = "", gitUsername = "", gitToken = "",
                    autoCommit = false, autoPullMinutes = 0),
                runtime = AppSettings.Default.runtime,
                tools = prior.tools.copy(exportDirectory = ""),
                workspace = prior.workspace.copy(activeToolId = ToolId.Mootool.id)
            )
            recovered.ensureCreated()
            SettingsRepository(recovered).save(safe)
            ProductMarker.refresh(recovered)
            if (Files.exists(published, NOFOLLOW_LINKS)) BackupArchivePolicy.invalid("Recovery path already exists")
            checkDestination(directories, published, externalVaults)
            if (Thread.currentThread().isInterrupted) throw java.io.InterruptedIOException("Recovery cancelled")
            Files.move(staging, published) // Fresh same-parent UUID path, never replace.
            return BackupRestoreResult(published, expected.files.map { it.path })
        } finally {
            // Only this exact newly created UUID stage is owned by the operation.
            if (Files.isDirectory(staging, NOFOLLOW_LINKS)) Files.walk(staging).use { paths ->
                paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
            }
        }
    }

    internal fun validateRecoveredSettings(dirs: AppDirectories) {
        val safe = readSettings(dirs.settingsFile)
        check(!safe.general.autoCheckUpdates && !safe.general.autoDownloadUpdates &&
            !safe.network.proxyEnabled && safe.network.proxyHost.isEmpty() &&
            safe.network.proxyUsername.isEmpty() && safe.network.proxyPassword.isEmpty() &&
            safe.data.directory.isEmpty() && safe.vault.quickNotePath.isEmpty() &&
            safe.vault.jsonPath.isEmpty() && safe.vault.gitRemote.isEmpty() &&
            safe.vault.gitUsername.isEmpty() && safe.vault.gitToken.isEmpty() &&
            !safe.vault.autoCommit && safe.vault.autoPullMinutes == 0 &&
            safe.runtime == AppSettings.Default.runtime && safe.tools.exportDirectory.isEmpty() &&
            safe.workspace.activeToolId == ToolId.Mootool.id) { "Recovered settings no longer match the isolated profile" }
    }

    private fun readSettings(file: Path): AppSettings {
        if (!Files.isRegularFile(file, NOFOLLOW_LINKS) || Files.size(file) > BackupArchivePolicy.MAX_MANIFEST)
            BackupArchivePolicy.invalid("Invalid settings record")
        return runCatching { json.decodeFromString<AppSettings>(Files.readString(file)) }
            .getOrElse { BackupArchivePolicy.invalid("Settings cannot be decoded") }
    }

    private data class SourceFile(val zipPath: String, val file: Path, val size: Long, val modified: java.nio.file.attribute.FileTime, val key: Any?)
    private fun collectSources(directories: AppDirectories, snapshot: Path, settings: Path, quickNoteRoot: Path, jsonRoot: Path): List<SourceFile> {
        val files = ArrayList<SourceFile>()
        addIfRegular(files, settings, "config/${ProductIdentity.SETTINGS_FILE}")
        addIfRegular(files, snapshot, "data/${ProductIdentity.DATABASE_NAME}")
        fun collect(root: Path, prefix: String, excludedTop: Set<String>) {
            if (!Files.exists(root, NOFOLLOW_LINKS)) return
            require(Files.isDirectory(root, NOFOLLOW_LINKS)) { "Backup source root must be a real directory" }
            Files.walkFileTree(root, object : java.nio.file.SimpleFileVisitor<Path>() {
                override fun preVisitDirectory(dir: Path, attrs: BasicFileAttributes): java.nio.file.FileVisitResult {
                    if (dir != root && (BackupArchivePolicy.aliases(dir.fileName.toString()) == ".git" || root.relativize(dir).getName(0).toString() in excludedTop))
                        return java.nio.file.FileVisitResult.SKIP_SUBTREE
                    return java.nio.file.FileVisitResult.CONTINUE
                }
                override fun visitFile(file: Path, attrs: BasicFileAttributes): java.nio.file.FileVisitResult {
                    val relative = root.relativize(file).invariantSeparatorsPathString
                    if (relative.substringBefore('/') in excludedTop || BackupArchivePolicy.aliases(file.fileName.toString()) in setOf(".git", ".git-credentials"))
                        return java.nio.file.FileVisitResult.CONTINUE
                    if (!attrs.isRegularFile || attrs.isSymbolicLink) BackupArchivePolicy.invalid("Backup source contains a special file or symbolic link")
                    addIfRegular(files, file, "$prefix/$relative")
                    return java.nio.file.FileVisitResult.CONTINUE
                }
            })
        }
        collect(directories.dataRoot, "data", skippedDataNames + setOf("vaults", ProductIdentity.DATABASE_NAME,
            "${ProductIdentity.DATABASE_NAME}-wal", "${ProductIdentity.DATABASE_NAME}-shm", "${ProductIdentity.DATABASE_NAME}-journal", "instance.lock", ProfileLease.DATA_LOCK))
        collect(quickNoteRoot, "data/vaults/quick-note", emptySet())
        collect(jsonRoot, "data/vaults/json", emptySet())
        return files.sortedBy { it.zipPath }
    }

    private fun addIfRegular(files: MutableList<SourceFile>, file: Path, zipPath: String) {
        if (Files.exists(file, NOFOLLOW_LINKS)) {
            val a = Files.readAttributes(file, BasicFileAttributes::class.java, NOFOLLOW_LINKS)
            if (!a.isRegularFile) BackupArchivePolicy.invalid("Backup source is not a regular file")
            if (files.size >= BackupArchivePolicy.MAX_FILES) BackupArchivePolicy.invalid("Too many backup source files")
            files += SourceFile(zipPath, file, a.size(), a.lastModifiedTime(), a.fileKey())
        }
    }

    private fun checkDestination(directories: AppDirectories, zipPath: Path, extraRoots: List<Path> = emptyList()) {
        val zip = zipPath.toAbsolutePath().normalize()
        val canonicalParent = zip.parent?.toRealPath() ?: BackupArchivePolicy.escaped("Invalid backup parent")
        val canonical = canonicalParent.resolve(zip.fileName)
        (listOf(directories.dataRoot, directories.configRoot, directories.cacheRoot, directories.logRoot) + extraRoots).forEach { root ->
            val base = root.toAbsolutePath().normalize()
            val realBase = if (Files.exists(base)) base.toRealPath() else base
            if (zip.startsWith(base) || canonical.startsWith(realBase)) BackupArchivePolicy.escaped("Backup path cannot be inside a source directory")
        }
    }
}
