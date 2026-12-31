package com.rememberber.mootool.next.compose.update

import java.security.KeyPairGenerator
import java.security.Signature
import java.security.MessageDigest
import java.nio.file.Files
import java.net.URI
import java.util.HexFormat
import kotlin.test.*

class ComposeUpdateTrustTest {
    private val key = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
    private val version = "0.8.1"
    private val payload = "synthetic signed Compose update".toByteArray()
    private fun hash(algorithm: String) = HexFormat.of().formatHex(MessageDigest.getInstance(algorithm).digest(payload))
    private fun body(version: String = this.version): ByteArray = buildString {
        appendLine("repository=rememberber/MooTool")
        appendLine("product=next-compose")
        appendLine("tag=next-compose-v$version")
        appendLine("commit=" + "a".repeat(40))
        appendLine("keyId=mootool-next-compose-ota-v1")
        appendLine("dataSchema=1")
        appendLine("databaseMigration=2")
        for (platform in ComposeUpdateTrust.PLATFORMS.sorted()) appendLine(
            "$platform\t${ComposeUpdateTrust.name(version, platform)}\t${payload.size}\t${hash("SHA-256")}\t${hash("SHA-512")}"
        )
    }.toByteArray()
    private fun sign(body: ByteArray, domain: String = "mootool-next-compose-update-v1\n"): ByteArray =
        Signature.getInstance("Ed25519").run { initSign(key.private); update(domain.toByteArray()); update(body); sign() }

    @Test fun nativeLauncherClasspathUsesTargetSeparatorAndRejectsAliases() {
        val root = Files.createTempDirectory("compose-native-cfg-").toRealPath()
        val app = Files.createDirectory(root.resolve("app"))
        val cfg = app.resolve("MooTool Next Compose.cfg")
        val name = "composeApp-desktop-" + "a".repeat(32) + ".jar"
        val main = Files.write(app.resolve(name), byteArrayOf(1))
        val prefix = "app.classpath=\$APPDIR"
        val mainClass = "app.mainclass=com.rememberber.mootool.next.compose.MainKt"
        fun write(vararg entries:String) = Files.writeString(cfg, (listOf("[Application]", mainClass) + entries).joinToString("\r\n", postfix="\r\n"))
        try {
            write("$prefix\\$name", "$prefix\\library-a.jar")
            assertEquals(main, ComposeUpdateArchive.mainJar(root, "windows-x64"))
            write("$prefix/$name", "$prefix/library-a.jar")
            assertEquals(main, ComposeUpdateArchive.mainJar(root, "windows-x64"))
            for (bad in listOf(
                listOf("$prefix\\$name", "$prefix/$name"),
                listOf("$prefix\\$name", "$prefix\\${name.uppercase()}"),
                listOf("$prefix\\$name", "$prefix\\..\\$name"),
                listOf("$prefix\\$name", "$prefix\\composeApp-desktop-${"b".repeat(32)}.jar"),
                listOf("$prefix\\$name", "app.mainclass=other.Main"),
                listOf("$prefix\\$name", "app.mainjar=unexpected.jar")
            )) {
                write(*bad.toTypedArray())
                assertFailsWith<java.io.IOException> { ComposeUpdateArchive.mainJar(root, "windows-x64") }
            }
            val linux = Files.createDirectories(root.resolve("lib/app"))
            Files.write(linux.resolve(name), byteArrayOf(1))
            Files.writeString(linux.resolve(cfg.fileName), "$mainClass\n$prefix\\$name\n")
            assertFailsWith<java.io.IOException> { ComposeUpdateArchive.mainJar(root, "linux-x64") }
            Files.writeString(linux.resolve(cfg.fileName), "$mainClass\n$prefix/$name\n")
            assertEquals(linux.resolve(name), ComposeUpdateArchive.mainJar(root, "linux-x64"))
        } finally { Files.walk(root).use { it.sorted(Comparator.reverseOrder()).forEach(Files::deleteIfExists) } }
    }

    @Test fun launcherQuiescenceRequiresTwoConsecutiveEmptyScansAndBoundedWait() {
        val clock = java.util.concurrent.atomic.AtomicLong()
        val scans = listOf(false, true, false, true, true).iterator()
        var observations = 0
        val quiet = ComposeUpdateHelper.awaitQuiescent(
            { observations++; scans.next() }, 10L, { clock.get() }, { clock.incrementAndGet() }
        )
        assertTrue(quiet)
        assertEquals(5, observations) // A single empty scan followed by a live process never permits replacement.
        clock.set(0)
        observations = 0
        assertFalse(ComposeUpdateHelper.awaitQuiescent(
            { observations++; false }, 4L, { clock.get() }, { clock.incrementAndGet() }
        ))
        assertEquals(4, observations) // Persistent exact-app instance fails safely at the deadline.
        clock.set(0)
        assertFailsWith<InterruptedException> {
            ComposeUpdateHelper.awaitQuiescent({ false }, 4L, { clock.get() }, { throw InterruptedException("cancel") })
        }
    }

    @Test fun exactSignatureAndBothDigests() {
        val bytes = body()
        val release = ComposeUpdateTrust.verify(bytes, sign(bytes), version, "0.8.0", "0.8.0", key.public)
        assertEquals(3, release.assets().size)
        val file = Files.createTempFile("compose-ota-fixture-", ".zip")
        try {
            Files.write(file, payload)
            ComposeUpdateTrust.validateFile(file, release.forPlatform("macos-arm64"))
            Files.write(file, payload.copyOf().apply { this[0] = 0 })
            assertFails { ComposeUpdateTrust.validateFile(file, release.forPlatform("macos-arm64")) }
        } finally { Files.deleteIfExists(file) }
    }

    @Test fun rejectsIntelAndRequiresExactlyThreeSupportedSignedPlatforms() {
        assertFails { ComposeUpdateTrust.platform("Mac OS X", "x86_64") }
        assertEquals("macos-arm64", ComposeUpdateTrust.platform("Mac OS X", "aarch64"))
        val bytes=body()
        val release=ComposeUpdateTrust.verify(bytes,sign(bytes),version,"0.8.0","0.8.0",key.public)
        assertEquals(setOf("linux-x64","macos-arm64","windows-x64"),release.assets().keys)
        assertFails { release.forPlatform("macos-x64") }
        val incomplete=bytes.decodeToString().lineSequence().filterNot { it.startsWith("macos-arm64\t") }.joinToString("\n").toByteArray()
        assertFails { ComposeUpdateTrust.verify(incomplete,sign(incomplete),version,"0.8.0","0.8.0",key.public) }
        val extra=(bytes.decodeToString()+"macos-x64\tMooTool-Next-Compose-$version-macos-x64-update.zip\t${payload.size}\t${hash("SHA-256")}\t${hash("SHA-512")}\n").toByteArray()
        assertFails { ComposeUpdateTrust.verify(extra,sign(extra),version,"0.8.0","0.8.0",key.public) }
        val macho=Files.createTempFile("compose-mach-o-arch-", ".bin")
        try {
            fun header(cpu:Int)=java.nio.ByteBuffer.allocate(64).order(java.nio.ByteOrder.LITTLE_ENDIAN).putInt(0xfeedfacf.toInt()).putInt(cpu).array()
            Files.write(macho,header(0x0100000c));ComposeUpdateArchive.assertArch(macho,"macos-arm64")
            Files.write(macho,header(0x01000007));assertFailsWith<java.io.IOException> { ComposeUpdateArchive.assertArch(macho,"macos-arm64") }
        } finally { Files.deleteIfExists(macho) }
    }

    @Test fun rejectsOtherEditionDowngradeSchemaAliasAndTamper() {
        val original = body(); val signature = sign(original)
        assertFails { ComposeUpdateTrust.verify(original, sign(original,"mootool-next-fx-update-v1\n"), version,"0.8.0","0.8.0",key.public) }
        assertFails { ComposeUpdateTrust.verify(original, signature, version,"0.8.1","0.8.1",key.public) }
        assertFails { ComposeUpdateTrust.verify(original, signature, version,"0.8.0","0.9.0",key.public) }
        for (modification in listOf(
            original.decodeToString().replace("databaseMigration=2", "databaseMigration=3"),
            original.decodeToString().replace("dataSchema=1", "dataSchema=9"),
            original.decodeToString().replace("product=next-compose", "product=next-fx"),
            original.decodeToString().replace("macos-arm64", "macos-x64"),
            original.decodeToString().replace("linux-x64", "windows-x64")
        )) {
            val bytes = modification.toByteArray()
            assertFails { ComposeUpdateTrust.verify(bytes, sign(bytes), version,"0.8.0","0.8.0",key.public) }
        }
        assertFails { ComposeUpdateTrust.verify(body("0.8.2"),signature,"0.8.2","0.8.0","0.8.0",key.public) }
        assertFalse(ComposeUpdateTrust.allowedDownload(URI("https://github.com.evil.invalid/a")))
        assertFalse(ComposeUpdateTrust.allowedDownload(URI("http://github.com/a")))
        assertTrue(ComposeUpdateTrust.allowedDownload(URI("https://release-assets.githubusercontent.com/a")))
        val expected = System.getenv("COMPOSE_RELEASE_KEY_FINGERPRINT")
        if (expected == null) assertFalse(ComposeUpdateTrust.trustConfigured())
        else {
            assertTrue(ComposeUpdateTrust.trustConfigured())
            val actual = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(ComposeUpdateTrust.pinnedKey().encoded))
            assertEquals(expected,actual)
            // Independent fixture keys must not verify under the pinned production key.
            assertFails { ComposeUpdateTrust.verify(original, signature, version,"0.8.0","0.8.0",ComposeUpdateTrust.pinnedKey()) }
        }
    }

    @Test fun cacheAndVersionFloorFailClosed() {
        val root = Files.createTempDirectory("compose-signed-state-").toRealPath()
        val cache = Files.createDirectory(root.resolve("cache"))
        val state = Files.createDirectory(root.resolve("state"))
        try {
            val owned = Files.createDirectory(cache.resolve("verified-123"))
            val bytes = body(); val sig = sign(bytes)
            Files.writeString(owned.resolve("owner"), "next-compose-verified-cache-v1\n")
            Files.write(owned.resolve(ComposeUpdateTrust.MANIFEST),bytes)
            Files.write(owned.resolve(ComposeUpdateTrust.SIGNATURE),sig)
            val file=owned.resolve(ComposeUpdateTrust.name(version,"macos-arm64"))
            Files.write(file,payload)
            assertTrue(ComposeUpdateCache.reopen(cache,"0.8.0","0.8.0","macos-arm64",key.public).isPresent)
            assertEquals("0.8.0",ComposeUpdateFloor.read(state,"0.8.0"))
            ComposeUpdateFloor.recordReady(state,"0.8.0","0.8.1")
            assertEquals("0.8.1",ComposeUpdateFloor.read(state,"0.8.0"))
            assertFails { ComposeUpdateFloor.recordReady(state,"0.8.0","0.8.0") }
            Files.write(file,payload.copyOf().apply{ this[0]=0 })
            assertFalse(ComposeUpdateCache.reopen(cache,"0.8.0","0.8.0","macos-arm64",key.public).isPresent)
        } finally { Files.walk(root).use { it.sorted(Comparator.reverseOrder()).forEach(Files::deleteIfExists) } }
    }
}
