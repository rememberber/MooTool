package com.rememberber.mootool.next.compose.storage

import com.rememberber.mootool.next.compose.app.AppPaths
import kotlin.io.path.createTempDirectory
import kotlin.io.path.exists
import kotlin.test.Test
import kotlin.test.assertNotEquals
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class AppDatabaseRebindTest {
    @Test
    fun rebindSwitchesSqlitePath() {
        val bootstrap = AppPaths.resolve(createTempDirectory("mootool-db-rebind-").toString()).also { it.ensureCreated() }
        val altRoot = createTempDirectory("alt-data-root-")
        val database = AppDatabase(bootstrap)
        val originalFile = bootstrap.databaseFile
        val nextDirs = bootstrap.copy(dataRoot = altRoot)
        database.rebindDataDirectories(nextDirs)
        assertNotEquals(originalFile, nextDirs.databaseFile)
        assertTrue(nextDirs.databaseFile.parent.exists())
        database.close()
    }
    @Test
    fun competingDataRootAndFailedRebindLeaveOriginalDatabaseUsable() {
        val a = AppPaths.resolve(createTempDirectory("compose-owned-a-").toString()).also { it.ensureCreated() }
        val b = AppPaths.resolve(createTempDirectory("compose-owned-b-").toString()).also { it.ensureCreated() }
        AppDatabase(a).use { first ->
            HistoryRepository(first).save("quickNote", "save", "kept", "original", "")
            assertFailsWith<IllegalStateException> { AppDatabase(a) }
            AppDatabase(b).use {
                assertFailsWith<IllegalStateException> { first.rebindDataDirectories(b) }
                assertEquals("kept", HistoryRepository(first).list("quickNote").single().summary)
                HistoryRepository(first).save("quickNote", "save", "still writable", "body", "")
            }
            first.rebindDataDirectories(b)
            assertTrue(HistoryRepository(first).list("quickNote").isEmpty())
        }
        AppDatabase(a).use { assertEquals(2, HistoryRepository(it).list("quickNote").size) }
    }

    @Test
    fun profileLeaseNeverUnlinksAndSamePathRejectsConcurrentOwner() {
        val dirs=AppPaths.resolve(createTempDirectory("compose-config-lease-").toString()).also { it.ensureCreated() }
        ProfileLease.acquire(dirs.lockFile).use { _ ->
            assertFailsWith<IllegalStateException> { ProfileLease.acquire(dirs.lockFile) }
        }
        assertTrue(dirs.lockFile.exists())
        ProfileLease.acquire(dirs.lockFile).use { assertTrue(it.isOpen) }
    }
}
