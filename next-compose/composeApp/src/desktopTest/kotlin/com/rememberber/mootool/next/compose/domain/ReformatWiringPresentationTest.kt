package com.rememberber.mootool.next.compose.domain

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ReformatWiringPresentationTest {
    @Test
    fun shouldToastFormatFailure() {
        assertTrue(ReformatWiringPresentation.shouldToastFormatFailure(IllegalStateException()))
    }

    @Test
    fun canRunFormatRequiresInputAndNotBusy() {
        assertFalse(ReformatWiringPresentation.canRunFormat(busy = true, inputNotBlank = true))
        assertFalse(ReformatWiringPresentation.canRunFormat(busy = false, inputNotBlank = false))
        assertTrue(ReformatWiringPresentation.canRunFormat(busy = false, inputNotBlank = true))
    }

    @Test
    fun toolbarActionEnabledMatchesGuards() {
        assertFalse(ReformatWiringPresentation.formatActionEnabled(busy = true, inputNotBlank = true))
        assertTrue(ReformatWiringPresentation.formatActionEnabled(busy = false, inputNotBlank = true))
        assertFalse(ReformatWiringPresentation.copyResultActionEnabled(""))
        assertTrue(ReformatWiringPresentation.copyResultActionEnabled("formatted"))
        assertFalse(ReformatWiringPresentation.saveResultActionEnabled("  "))
        assertTrue(ReformatWiringPresentation.saveResultActionEnabled("out"))
    }

    @Test
    fun defaultSaveFileNameMatchesSaveResult() {
        assertEquals(
            "App.java",
            ReformatWiringPresentation.defaultSaveFileName("App.java", ReformatType.Java),
        )
        assertEquals(
            "formatted.conf",
            ReformatWiringPresentation.defaultSaveFileName("", ReformatType.Nginx),
        )
    }

    @Test
    fun runFormatUsesReformatEngine() {
        val outcome = ReformatWiringPresentation.runFormat(
            "server { listen 80; }",
            ReformatType.Nginx,
            2,
        )
        assertTrue(outcome is ReformatWiringPresentation.FormatRunOutcome.Success)
        outcome as ReformatWiringPresentation.FormatRunOutcome.Success
        assertTrue(outcome.output.contains("listen 80"))
    }

    @Test
    fun formatErrorMessageUsesLocatedKeyWhenLinePresent() {
        val message = ReformatWiringPresentation.formatErrorMessage(
            ReformatException("bad", "xml", line = 2, column = 3),
        )
        assertEquals("reformat.error.located", message.key)
        assertEquals("2", message.params["line"])
    }

    @Test
    fun inferTypeFromFileNameMatchesExtensions() {
        assertEquals(ReformatType.Java, ReformatWiringPresentation.inferTypeFromFileName("App.java"))
        assertEquals(ReformatType.Nginx, ReformatWiringPresentation.inferTypeFromFileName("site.conf"))
        assertEquals(ReformatType.Html, ReformatWiringPresentation.inferTypeFromFileName("index.htm"))
        assertEquals(null, ReformatWiringPresentation.inferTypeFromFileName("readme.txt"))
    }

    @Test
    fun shouldToastFailures() {
        assertTrue(ReformatWiringPresentation.shouldToastFormatFailure(IllegalStateException()))
        assertTrue(ReformatWiringPresentation.shouldToastIoFailure(IllegalStateException()))
    }

    @Test
    fun runReadSourceFileReturnsContentAndInferredType() {
        val file = kotlin.io.path.createTempFile(suffix = ".xml").toFile()
        try {
            file.writeText("<root/>")
            val outcome = ReformatWiringPresentation.runReadSourceFile(file)
            assertTrue(outcome is ReformatWiringPresentation.ReadSourceOutcome.Success)
            outcome as ReformatWiringPresentation.ReadSourceOutcome.Success
            assertEquals("<root/>", outcome.content)
            assertEquals(ReformatType.Xml, outcome.inferredType)
        } finally {
            file.delete()
        }
    }
    @Test fun `export is exclusive and malformed utf8 import rejected`() {
        val root = kotlin.io.path.createTempDirectory("format-safe").toFile()
        try {
            val existing = root.resolve("original.xml").apply { writeText("original") }
            assertTrue(ReformatWiringPresentation.runWriteResult(existing, "replacement") is ReformatWiringPresentation.WriteResultOutcome.Failure)
            assertEquals("original", existing.readText())
            val target = root.resolve("new.xml")
            assertTrue(ReformatWiringPresentation.runWriteResult(target, "<r>文本</r>") is ReformatWiringPresentation.WriteResultOutcome.Success)
            assertEquals("<r>文本</r>", target.readText())
            val invalid = root.resolve("invalid.xml").apply { writeBytes(byteArrayOf(0xc3.toByte(), 0x28)) }
            assertTrue(ReformatWiringPresentation.runReadSourceFile(invalid) is ReformatWiringPresentation.ReadSourceOutcome.Failure)
        } finally { root.deleteRecursively() }
    }
}
