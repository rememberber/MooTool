package com.rememberber.mootool.next.compose.domain

import com.rememberber.mootool.next.compose.model.HistoryRecord
import com.rememberber.mootool.next.compose.sessions.ConfigSession
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.assertFalse
import kotlin.test.assertNotNull

class ConfigHistoryRestoreTest {
    @Test
    fun restoresValidateTab() {
        val session = ConfigSession()
        val item = HistoryRecord(
            toolId = "config",
            operation = "validate",
            summary = "validate",
            input = "a: 1",
            output = "valid",
            options = ConfigHistoryMetadata.VALIDATE,
            createdAt = "",
        )
        ConfigHistoryRestore.apply(session, item)
        assertEquals("validate", session.tab)
        assertEquals("a: 1", session.validateSource)
        assertEquals(true, session.valid)
    }

    @Test
    fun restoresToYamlConvertTab() {
        val session = ConfigSession()
        ConfigHistoryRestore.apply(
            session,
            HistoryRecord(
                toolId = "config",
                operation = "convert",
                summary = "to yaml",
                input = "a=1",
                output = "a: 1",
                options = ConfigHistoryMetadata.TO_YAML,
                createdAt = "",
            ),
        )
        assertEquals("convert", session.tab)
        assertEquals("a=1", session.properties)
        assertEquals("a: 1", session.yaml)
    }
    @Test fun `late config results cannot update either changed pane`() {
        val session = ConfigSession()
        val request = assertNotNull(session.begin())
        session.yaml = "new target"
        assertFalse(session.finish(request))
        val old = assertNotNull(session.begin())
        session.invalidate()
        val current = assertNotNull(session.begin())
        assertFalse(session.finish(old))
        assertTrue(session.busy)
        assertTrue(session.finish(current))
    }
    @Test fun `format history preserves source and invalid validation state`() {
        val session = ConfigSession()
        val record = HistoryRecord(toolId="ymlProperties",operation="format",summary="format",input="a: {b: 1}",output="a:\n  b: 1",options=ConfigHistoryMetadata.FORMAT,createdAt="")
        ConfigHistoryRestore.apply(session,record)
        assertEquals(record.input,session.validateSource)
        assertEquals(record.output,session.formattedResult)
        ConfigHistoryRestore.apply(session,record.copy(options=ConfigHistoryMetadata.VALIDATE_ERROR,output="invalid"))
        assertEquals(false,session.valid)
        assertEquals("",session.formattedResult)
    }
}
