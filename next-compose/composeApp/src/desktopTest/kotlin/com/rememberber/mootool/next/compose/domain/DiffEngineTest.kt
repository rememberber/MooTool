package com.rememberber.mootool.next.compose.domain

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class DiffEngineTest {
    @Test
    fun buildsJavaCompatibleCharacterRangesAndWholeLineChanges() {
        val result = DiffEngine.compare("one\ntwo\n", "one\nthree\nplus\n", false)
        assertEquals(1, result.changed)
        assertEquals(1, result.added)
        assertEquals(0, result.removed)
        assertEquals(
            listOf(
                DiffSegment(DiffSegmentType.Change, 5, 7, 5, 9, false),
                DiffSegment(DiffSegmentType.Insert, -1, -1, 10, 14, true)
            ),
            result.segments
        )
    }

    @Test
    fun createsThreeLineContextUnifiedFormat() {
        val result = DiffEngine.compare("one\ntwo\n", "one\nthree\nplus\n", false)
        assertEquals(
            listOf("--- old", "+++ new", "@@ -1,3 +1,4 @@", " one", "-two", "+three", "+plus", " ").joinToString("\n"),
            result.unified
        )
        assertEquals(
            listOf(
                UnifiedSpanType.HeaderLine,
                UnifiedSpanType.HeaderLine,
                UnifiedSpanType.HunkLine,
                UnifiedSpanType.DeleteLine,
                UnifiedSpanType.AddLine,
                UnifiedSpanType.AddLine
            ),
            result.unifiedView.lineSpans.map { it.type }
        )
        assertEquals(1, result.unifiedView.characterEventCount)
    }

    @Test
    fun ignoresWhitespaceOnlyCharacterDifferencesWithoutHidingUnifiedPatch() {
        val result = DiffEngine.compare("one  two\n", "one two\n", true)
        assertEquals(emptyList(), result.segments)
        assertTrue(result.unified.contains("-one  two"))
        assertTrue(result.unified.contains("+one two"))
        assertEquals(emptyList(), result.unifiedView.characterSpans)
    }

    @Test
    fun retainsTrailingEmptyLinesAndReportsCompleteInsertedAndDeletedLines() {
        val inserted = DiffEngine.compare("same\n", "same\nnew\n", false)
        val deleted = DiffEngine.compare("same\nold\n", "same\n", false)
        assertTrue(
            inserted.segments.contains(DiffSegment(DiffSegmentType.Insert, -1, -1, 5, 8, true))
        )
        assertTrue(
            deleted.segments.contains(DiffSegment(DiffSegmentType.Delete, 5, 8, -1, -1, true))
        )
    }

    @Test
    fun returnsNoPatchForIdenticalEmptyText() {
        val result = DiffEngine.compare("", "", false)
        assertEquals(emptyList(), result.segments)
        assertEquals("", result.unified)
        assertEquals(0, result.added)
        assertEquals(0, result.removed)
        assertEquals(0, result.changed)
    }

    @Test
    fun splitsCrLfAsOneTerminatorAndKeepsUnicodeOffsets() {
        val result = DiffEngine.compare("hi\r\nold\r\n", "hi\r\n😀\r\n", false)
        assertTrue(result.segments.any { it.type == DiffSegmentType.Change || it.type == DiffSegmentType.Delete })
        assertTrue(result.unified.contains("-old"))
        assertTrue(result.unified.contains("+😀"))
    }
    @Test fun `unicode changes never highlight half a surrogate pair`() {
        val result=DiffEngine.compare("x🚀y","x🚁y",false)
        val segment=result.segments.single()
        assertEquals(1,segment.leftStart);assertEquals(3,segment.leftEnd)
        assertEquals(1,segment.rightStart);assertEquals(3,segment.rightEnd)
    }
    @Test fun `large unrelated inputs yield complete bounded coarse replacement`() {
        val left=(0 until 20_000).joinToString("\n"){"left-$it"}
        val right=(0 until 20_000).joinToString("\n"){"right-$it"}
        val result=DiffEngine.compare(left,right,false)
        assertTrue(result.limitedDetail)
        assertEquals(20_000,result.changed)
        assertTrue(result.unified.contains("-left-19999"));assertTrue(result.unified.contains("+right-19999"))
        assertTrue(DiffEngine.compare("same\n".repeat(20_000),"same\n".repeat(20_000),false).segments.isEmpty())
    }
    @Test fun `patch content beginning with dashes is not a header`() {
        val result=DiffEngine.compare("--old","++new",false)
        assertTrue(result.unifiedView.lineSpans.any { it.type==UnifiedSpanType.DeleteLine })
        assertTrue(result.unifiedView.lineSpans.any { it.type==UnifiedSpanType.AddLine })
    }
}
