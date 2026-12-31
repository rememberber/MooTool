package com.rememberber.mootool.next.compose.domain

import com.rememberber.mootool.next.compose.model.HistoryRecord
import com.rememberber.mootool.next.compose.sessions.ReformatSession
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class ReformatHistoryRestoreTest {
    @Test
    fun restoresTextTabOutput() {
        val session = ReformatSession()
        val options = ReformatHistoryMetadata.encode(ReformatType.Java, "text", 4)
        ReformatHistoryRestore.apply(
            session,
            HistoryRecord(
                id = 1,
                toolId = "reformat",
                operation = "s",
                summary = "s",
                input = "in",
                output = "out",
                options = options,
                createdAt = "0",
            ),
        )
        assertEquals(ReformatType.Java, session.type)
        assertEquals(4, session.indent)
        assertEquals("text", session.tab)
        assertEquals("in", session.text)
        assertEquals("out", session.textResult)
    }
    @Test fun `format preview preserves source and restores both panes`() {
        val session = ReformatSession().apply { text = "class Demo{}"; type = ReformatType.Java }
        val request = assertNotNull(session.beginFormat())
        val output = ReformatEngine.format(request.input, request.type, request.indent)
        assertTrue(session.finishFormat(request, output))
        assertEquals("class Demo{}", session.text)
        assertEquals(output, session.textResult)
        val restored = ReformatSession().apply { restore(session.snapshot()) }
        assertEquals(session.text, restored.text)
        assertEquals(output, restored.textResult)
    }

    @Test fun `stale completion never replaces edited source or newer result`() {
        val session = ReformatSession().apply { text = "original" }
        val old = assertNotNull(session.beginFormat())
        session.invalidateFormat(clearResult = true)
        session.text = "changed"
        val current = assertNotNull(session.beginFormat())
        assertFalse(session.finishFormat(old, "obsolete"))
        assertTrue(session.busy)
        assertTrue(session.finishFormat(current, "changed result"))
        assertEquals("changed", session.text)
        assertEquals("changed result", session.textResult)
        val cancelled = assertNotNull(session.beginFormat())
        session.invalidateFormat()
        assertFalse(session.finishFormat(cancelled, "stale"))
        assertEquals("changed result", session.textResult)
    }
}
