package com.rememberber.mootool.next.compose.storage

import com.rememberber.mootool.next.compose.app.AppPaths
import com.rememberber.mootool.next.compose.app.ProductIdentity
import com.rememberber.mootool.next.compose.model.AppSettings
import java.nio.file.Files
import java.util.zip.ZipFile
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.io.path.createDirectories
import kotlin.io.path.readText
import kotlin.io.path.writeText
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue
import kotlin.test.assertFalse

class BackupEngineTest {
    @Test
    fun legacyBackupWithSafeInventoryCanRecoverButTransientDatabaseFilesAreRefused() {
        val parent=Files.createTempDirectory("compose-legacy-backup-")
        val active=AppPaths.resolve(parent.resolve("active").toString()).also { it.ensureCreated() }
        SettingsRepository(active).save(AppSettings.Default)
        val content="{\"general\":{\"language\":\"en-US\"}}".toByteArray()
        fun archive(name:String,records: Map<String,ByteArray>): java.nio.file.Path {
            val zip=parent.resolve(name)
            val entries=records.map { (path, bytes) ->
                BackupFileEntry(path, java.security.MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) },bytes.size.toLong())
            }
            val manifest=BackupManifest(ProductIdentity.PRODUCT_ID,"0.7.0",1,"2026-01-01T00:00:00Z",entries)
            ZipOutputStream(Files.newOutputStream(zip)).use { out ->
                records.forEach { (path,bytes) -> out.putNextEntry(ZipEntry(path));out.write(bytes);out.closeEntry() }
                out.putNextEntry(ZipEntry("manifest.json"));out.write(Json.encodeToString(manifest).toByteArray());out.closeEntry()
            }
            return zip
        }
        val safe=archive("safe.zip",mapOf("config/settings.json" to content))
        val recovered=BackupEngine.restore(safe,BackupEngine.preview(safe),active,parent)
        val dirs=AppPaths.resolve(recovered.recoveredProfile.toString())
        BackupEngine.validateRecoveredSettings(dirs)
        SettingsRepository(dirs).save(AppSettings.Default)
        assertFailsWith<IllegalStateException> { BackupEngine.validateRecoveredSettings(dirs) }
        val wal=archive("legacy-transient.zip",mapOf("config/settings.json" to content,"data/${ProductIdentity.DATABASE_NAME}-wal" to byteArrayOf(1)))
        assertFailsWith<BackupException>{BackupEngine.preview(wal)}
        assertEquals(AppSettings.Default.general.language,SettingsRepository(active).load().general.language)
    }

    @Test
    fun exportsAndRestoresSettingsDatabaseAndVault() {
        val root = Files.createTempDirectory("mootool-compose-backup-src")
        val directories = AppPaths.resolve(root.toString()).also { it.ensureCreated() }
        SettingsRepository(directories).save(AppSettings.Default.copy(general = AppSettings.Default.general.copy(language = "en-US")))
        AppDatabase(directories).use { database ->
            HistoryRepository(database).save("quickNote", "save", "hello", "body", "")
        }
        val note = directories.quickNoteVault.resolve("hello.md")
        note.writeText("# hello")
        val zip = Files.createTempDirectory("mootool-compose-backup-zip").resolve("backup.zip")
        val exported = BackupEngine.export(directories, zip)
        assertEquals(ProductIdentity.PRODUCT_ID, exported.manifest.productId)
        assertTrue(exported.manifest.files.any { it.path.endsWith("settings.json") })
        assertTrue(exported.manifest.files.any { it.path.contains("hello.md") })
        val preview = BackupEngine.preview(zip)
        assertEquals(exported.manifest.files.size, preview.files.size)

        SettingsRepository(directories).save(AppSettings.Default.copy(general = AppSettings.Default.general.copy(language = "zh-CN")))
        note.writeText("# changed")
        AppDatabase(directories).use { database ->
            HistoryRepository(database).save("quickNote", "save", "other", "x", "")
        }

        val destination = Files.createTempDirectory("mootool-compose-recovered-parent")
        val restored = BackupEngine.restore(zip, preview, directories, destination)
        val recovered = AppPaths.resolve(restored.recoveredProfile.toString())
        assertTrue(Files.exists(restored.recoveredProfile))
        assertEquals("zh-CN", SettingsRepository(directories).load().general.language)
        assertEquals("# changed", note.readText())
        assertEquals("en-US", SettingsRepository(recovered).load().general.language)
        assertEquals("# hello", recovered.quickNoteVault.resolve("hello.md").readText())
        AppDatabase(recovered).use { database ->
            val items = HistoryRepository(database).list("quickNote")
            assertTrue(items.any { it.summary == "hello" })
            assertTrue(items.none { it.summary == "other" })
        }
    }

    @Test
    fun rejectsPathEscapeAndWrongProduct() {
        val root = Files.createTempDirectory("mootool-compose-backup-bad")
        val directories = AppPaths.resolve(root.toString()).also { it.ensureCreated() }
        SettingsRepository(directories).save(AppSettings.Default)
        val zip = Files.createTempDirectory("mootool-compose-backup-bad-zip").resolve("evil.zip")
        ZipOutputStream(Files.newOutputStream(zip)).use { stream ->
            stream.putNextEntry(ZipEntry("../secret.txt"))
            stream.write("nope".toByteArray())
            stream.closeEntry()
        }
        val escaped = assertFailsWith<BackupException> { BackupEngine.preview(zip) }
        assertEquals(BackupErrorCode.PATH_ESCAPE, escaped.code)

        val missing = Files.createTempDirectory("mootool-compose-backup-missing").resolve("empty.zip")
        ZipOutputStream(Files.newOutputStream(missing)).use { stream ->
            stream.putNextEntry(ZipEntry("readme.txt"))
            stream.write("x".toByteArray())
            stream.closeEntry()
        }
        val invalid = assertFailsWith<BackupException> { BackupEngine.preview(missing) }
        assertEquals(BackupErrorCode.INVALID_ARCHIVE, invalid.code)
    }
    @Test
    fun onlineWalExternalVaultAndKnownCredentialsAreHandledWithoutTouchingSource() {
        val source = Files.createTempDirectory("compose-p6-live-")
        val parent = Files.createTempDirectory("compose-p6-export-")
        val notes = Files.createTempDirectory("compose-p6-external-vault-")
        val dirs = AppPaths.resolve(source.toString()).also { it.ensureCreated() }
        val zip = parent.resolve("snapshot.zip")
        val settings = AppSettings.Default.copy(
            general = AppSettings.Default.general.copy(language = "en-US"),
            network = AppSettings.Default.network.copy(proxyEnabled = true, proxyPassword = "synthetic secret"),
            vault = AppSettings.Default.vault.copy(quickNotePath = notes.toString(), gitToken = "synthetic token", autoCommit = true),
            data = AppSettings.Default.data.copy(directory = dirs.dataRoot.toString())
        )
        SettingsRepository(dirs).save(settings)
        notes.resolve("real-note.md").writeText("original synthetic external note")
        notes.resolve(".git").createDirectories()
        notes.resolve(".git/config").writeText("synthetic secret git config")
        AppDatabase(dirs).use { db ->
            HistoryRepository(db).save("quickNote", "save", "before snapshot", "data", "")
            val result = BackupEngine.export(dirs, zip, db, notes, dirs.jsonVault)
            ZipFile(zip.toFile()).use { archive ->
                assertTrue(archive.getEntry("data/vaults/quick-note/real-note.md") != null)
                assertFalse(result.manifest.files.any { ".git/" in it.path || it.path.endsWith("-wal") })
                val raw = archive.getInputStream(archive.getEntry("config/settings.json")).bufferedReader().use { it.readText() }
                assertFalse(raw.contains("synthetic secret")); assertFalse(raw.contains("synthetic token"))
            }
            HistoryRepository(db).save("quickNote", "save", "after snapshot", "new", "")
            val recovered = BackupEngine.restore(zip, result.manifest, dirs, parent, listOf(notes))
            val copy = AppPaths.resolve(recovered.recoveredProfile.toString())
            val safe = SettingsRepository(copy).load()
            assertEquals("", safe.data.directory)
            assertEquals("", safe.vault.quickNotePath)
            assertFalse(safe.vault.autoCommit)
            assertFalse(safe.network.proxyEnabled)
            assertEquals("original synthetic external note", copy.quickNoteVault.resolve("real-note.md").readText())
            AppDatabase(copy).use { recoveredDb ->
                assertEquals(listOf("before snapshot"), HistoryRepository(recoveredDb).list("quickNote").map { it.summary })
            }
            assertTrue(HistoryRepository(db).list("quickNote").any { it.summary == "after snapshot" })
            assertEquals("synthetic secret", SettingsRepository(dirs).load().network.proxyPassword)
            assertEquals("original synthetic external note", notes.resolve("real-note.md").readText())
            assertFailsWith<BackupException> { BackupEngine.export(dirs, zip, db, notes, dirs.jsonVault) }
        }
    }

    @Test
    fun rejectsAliasAbsolutePathMissingHashAndChangedPreview() {
        val parent = Files.createTempDirectory("compose-p6-malformed-")
        val dirs = AppPaths.resolve(Files.createTempDirectory("compose-p6-empty-").toString()).also { it.ensureCreated() }
        SettingsRepository(dirs).save(AppSettings.Default)
        val safeZip = parent.resolve("valid.zip")
        val manifest = BackupEngine.export(dirs, safeZip).manifest
        fun archive(name: String, files: Map<String, ByteArray>, listed: BackupManifest): java.nio.file.Path {
            val zip = parent.resolve(name)
            ZipOutputStream(Files.newOutputStream(zip)).use { out ->
                files.forEach { (path, data) -> out.putNextEntry(ZipEntry(path)); out.write(data); out.closeEntry() }
                out.putNextEntry(ZipEntry("manifest.json")); out.write(Json.encodeToString(listed).toByteArray()); out.closeEntry()
            }
            return zip
        }
        val abs = archive("abs.zip",mapOf("/data/example" to byteArrayOf(1)),manifest)
        assertEquals(BackupErrorCode.PATH_ESCAPE, assertFailsWith<BackupException> { BackupEngine.preview(abs) }.code)
        val alias = archive("alias.zip",mapOf("data/Foo/a" to byteArrayOf(1),"data/foo/b" to byteArrayOf(2)),manifest)
        assertFailsWith<BackupException> { BackupEngine.preview(alias) }
        val missing = archive("missing.zip",emptyMap(),manifest)
        assertFailsWith<BackupException> { BackupEngine.preview(missing) }
        val entries = ZipFile(safeZip.toFile()).use { zip ->
            zip.entries().toList().filter { it.name != "manifest.json" }.associate { it.name to zip.getInputStream(it).use { input -> input.readBytes() } }
        }.toMutableMap()
        val name = entries.keys.first()
        entries[name] = entries.getValue(name).copyOf().apply { this[0] = (this[0].toInt() xor 1).toByte() }
        val tampered = archive("tampered.zip",entries,manifest)
        assertEquals(BackupErrorCode.HASH_MISMATCH,assertFailsWith<BackupException> { BackupEngine.preview(tampered) }.code)
        val before = Files.list(parent).use { it.count() }
        assertFailsWith<BackupException> {
            BackupEngine.restore(safeZip, manifest.copy(createdAt = "2020-01-01T00:00:00Z"), dirs,parent)
        }
        assertEquals(before,Files.list(parent).use { it.count() })
    }
}
