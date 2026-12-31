package com.rememberber.mootool.next.compose.domain

import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.io.path.writeText
import kotlin.io.path.exists
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class VaultConflictEngineTest {
    @Test
    fun ignoresTempGitAndAttachmentPaths() {
        assertTrue(VaultConflictEngine.shouldIgnore(".hidden.md", ignoreAttachments = false))
        assertTrue(VaultConflictEngine.shouldIgnore("note.md.tmp", ignoreAttachments = false))
        assertTrue(VaultConflictEngine.shouldIgnore(".git/HEAD", ignoreAttachments = false))
        assertTrue(VaultConflictEngine.shouldIgnore("attachments/a.png", ignoreAttachments = true))
        assertFalse(VaultConflictEngine.shouldIgnore("attachments/a.png", ignoreAttachments = false))
        assertFalse(VaultConflictEngine.shouldIgnore("note.md", ignoreAttachments = true))
    }

    @Test
    fun classifiesReloadConflictAndOwnWrites() {
        val path = "note.md"
        assertEquals(
            VaultChangeKind.Reload,
            VaultConflictEngine.decide(path, path, "saved", "saved", "external")
        )
        assertEquals(
            VaultChangeKind.Conflict,
            VaultConflictEngine.decide(path, path, "local", "saved", "external")
        )
        assertEquals(
            VaultChangeKind.Ignored,
            VaultConflictEngine.decide(path, path, "local", "saved", "saved")
        )
        assertEquals(
            VaultChangeKind.Ignored,
            VaultConflictEngine.decide(path, path, "same", "saved", "same")
        )
        assertEquals(
            VaultChangeKind.Ignored,
            VaultConflictEngine.decide(
                path,
                path,
                "local",
                "saved",
                "written",
                expectedOwnHash = VaultConflictEngine.sha256Text("written")
            )
        )
        assertEquals(
            VaultChangeKind.TreeChanged,
            VaultConflictEngine.decide("other.md", path, "local", "saved", "external")
        )
        assertEquals(
            VaultChangeKind.Deleted,
            VaultConflictEngine.decide(path, path, "saved", "saved", null)
        )
        assertEquals(
            VaultChangeKind.Conflict,
            VaultConflictEngine.decide(path, path, "local", "saved", null)
        )
    }

    @Test
    fun refusesOverwriteWhenDiskDiverged() {
        assertTrue(VaultConflictEngine.canOverwrite("saved", "saved", "local"))
        assertTrue(VaultConflictEngine.canOverwrite("saved", "local", "local"))
        assertFalse(VaultConflictEngine.canOverwrite("saved", "external", "local"))
        assertFalse(VaultConflictEngine.canOverwrite("saved", null, "local"))
        assertEquals("folder/note.local-42.md", VaultConflictEngine.conflictCopyName("folder/note.md", 42))
        assertEquals("draft.local-7.json", VaultConflictEngine.conflictCopyName("draft.json", 7))
    }

    @Test
    fun snapshotDiffAndPollingSeeExternalWrites() {
        val root = Files.createTempDirectory("mootool-compose-vault-watch-")
        try {
            root.resolve("note.md").writeText("old")
            val first = VaultRevisionMonitor(root, ignoreAttachments = true, intervalMs = 50) {}.snapshot()
            assertTrue(first.containsKey("note.md"))
            root.resolve("note.md").writeText("new")
            root.resolve("skip.tmp").writeText("tmp")
            val monitor = VaultRevisionMonitor(root, ignoreAttachments = true, intervalMs = 50) {}
            val next = monitor.snapshot()
            assertEquals(listOf("note.md"), monitor.diff(first, next))
            assertFalse(next.containsKey("skip.tmp"))

            val latch = CountDownLatch(1)
            val seen = mutableListOf<String>()
            val live = VaultRevisionMonitor(root, ignoreAttachments = true, intervalMs = 60) { paths ->
                seen += paths
                latch.countDown()
            }
            live.start()
            try {
                Thread.sleep(90)
                root.resolve("note.md").writeText("watched")
                assertTrue(latch.await(2, TimeUnit.SECONDS), "poller missed external write")
                assertTrue(seen.any { "note.md" in it })
            } finally {
                live.close()
            }
        } finally {
            root.toFile().deleteRecursively()
        }
    }

    @Test
    fun rebaselineAfterBulkImportAvoidsReplayDiff() {
        val root = Files.createTempDirectory("mootool-compose-vault-rebase-")
        try {
            root.resolve("seed.md").writeText("v1")
            val monitor = VaultRevisionMonitor(root, ignoreAttachments = true, intervalMs = 50) {}
            monitor.start()
            monitor.rebaseline()
            root.resolve("imported.md").writeText("new")
            val latch = CountDownLatch(1)
            val seen = mutableListOf<List<String>>()
            val live = VaultRevisionMonitor(root, ignoreAttachments = true, intervalMs = 60) { paths ->
                seen += paths
                latch.countDown()
            }
            live.start()
            live.rebaseline()
            try {
                Thread.sleep(90)
                root.resolve("later.md").writeText("x")
                assertTrue(latch.await(2, TimeUnit.SECONDS))
                assertEquals(listOf("later.md"), seen.single())
            } finally {
                live.close()
            }
            monitor.close()
        } finally {
            root.toFile().deleteRecursively()
        }
    }

    @Test
    fun rebaselineAfterLocalDeleteAvoidsSpuriousPoll() {
        val root = Files.createTempDirectory("mootool-compose-vault-delete-rebase-")
        val seen = java.util.concurrent.CopyOnWriteArrayList<List<String>>()
        val monitor = VaultRevisionMonitor(root, ignoreAttachments = true, intervalMs = 60) { paths ->
            seen += paths
        }
        try {
            root.resolve("keep.md").writeText("k")
            root.resolve("drop.md").writeText("d")
            monitor.start()
            monitor.rebaseline()
            monitor.performOwnDelete("drop.md") {
                Files.delete(root.resolve("drop.md"))
                // Leave enough time for an actual background poll to attempt
                // a scan while the confirmed deletion transaction is active.
                Thread.sleep(150)
            }
            Thread.sleep(150)
            assertTrue(seen.isEmpty(), "confirmed local delete should not surface as external change")
            root.resolve("keep.md").writeText("external")
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2)
            while (seen.isEmpty() && System.nanoTime() < deadline) Thread.sleep(10)
            assertEquals(listOf(listOf("keep.md")), seen.toList())
        } finally {
            monitor.close()
            root.toFile().deleteRecursively()
        }
    }

    @Test
    fun staleCapturedPollCannotReplayOwnDeleteOrSwallowExternalChanges() {
        val root = Files.createTempDirectory("mootool-compose-vault-stale-scan-")
        val monitor = VaultRevisionMonitor(root, ignoreAttachments = true) {}
        val captured = CountDownLatch(1)
        val resume = CountDownLatch(1)
        val pool = java.util.concurrent.Executors.newSingleThreadExecutor()
        try {
            Files.createDirectories(root.resolve("drop"))
            root.resolve("drop/note.md").writeText("inside")
            root.resolve("drop-sibling.md").writeText("outside")
            root.resolve("keep.md").writeText("old")
            monitor.rebaseline()
            val stale = pool.submit<List<String>> {
                monitor.pollOnce {
                    val before = monitor.snapshot()
                    captured.countDown()
                    check(resume.await(3, TimeUnit.SECONDS))
                    before
                }
            }
            assertTrue(captured.await(3, TimeUnit.SECONDS))
            monitor.performOwnDelete("drop") {
                Files.delete(root.resolve("drop/note.md"))
                Files.delete(root.resolve("drop"))
                root.resolve("keep.md").writeText("external-overlap")
                root.resolve("drop-sibling.md").writeText("external-sibling")
            }
            resume.countDown()
            assertTrue(stale.get(3, TimeUnit.SECONDS).isEmpty(), "stale captured snapshot must not commit")
            assertEquals(listOf("drop-sibling.md", "keep.md"), monitor.pollOnce())
            Files.createDirectories(root.resolve("drop"))
            root.resolve("drop/note.md").writeText("external-recreation")
            assertEquals(listOf("drop/note.md"), monitor.pollOnce())
            assertTrue(monitor.pollOnce().isEmpty())
        } finally {
            resume.countDown()
            pool.shutdownNow()
            monitor.close()
            root.toFile().deleteRecursively()
        }
    }

    @Test
    fun failedPartialOwnDeleteRemainsVisibleToMonitor() {
        val root = Files.createTempDirectory("mootool-compose-vault-partial-delete-")
        val monitor = VaultRevisionMonitor(root, ignoreAttachments = true) {}
        try {
            Files.createDirectories(root.resolve("drop"))
            root.resolve("drop/a.md").writeText("a")
            root.resolve("drop/b.md").writeText("b")
            root.resolve("keep.md").writeText("old")
            monitor.rebaseline()
            assertFailsWith<IllegalStateException> {
                monitor.performOwnDelete("drop") {
                    Files.delete(root.resolve("drop/a.md"))
                    root.resolve("keep.md").writeText("external-overlap")
                    error("fixture partial delete")
                }
            }
            assertEquals(listOf("drop/a.md", "keep.md"), monitor.pollOnce())
            assertTrue(root.resolve("drop/b.md").exists())
            assertTrue(monitor.pollOnce().isEmpty())
        } finally {
            monitor.close()
            root.toFile().deleteRecursively()
        }
    }
}
