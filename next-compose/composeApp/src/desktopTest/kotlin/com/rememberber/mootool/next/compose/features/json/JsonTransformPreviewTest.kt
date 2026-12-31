package com.rememberber.mootool.next.compose.features.json

import com.rememberber.mootool.next.compose.editor.EditorBuffer
import javax.swing.SwingUtilities
import kotlin.test.*

class JsonTransformPreviewTest {
    @Test fun previewIsNonDestructiveAndApplyIsSingleUndo() {
        SwingUtilities.invokeAndWait {
            val source=EditorBuffer("{\"v\":9007199254740993}")
            val original=source.text
            val p=JsonTransformPreview(source)
            val ticket=p.begin("a.json","/a","Formatted","format")
            val formatted="{\n  \"v\": 9007199254740993\n}"
            assertTrue(p.accept(ticket,formatted,"a.json","/a"))
            assertEquals(original,source.text)
            assertFalse(p.editor.area.isEditable)
            assertEquals(formatted,p.editor.text)
            assertNotNull(p.apply("a.json","/a"))
            assertEquals(formatted,source.text)
            source.undo()
            assertEquals(original,source.text)
        }
    }
    @Test fun staleTextPathRootAndOutOfOrderAreRejected(){
        SwingUtilities.invokeAndWait {
            val source=EditorBuffer("{}");val p=JsonTransformPreview(source)
            val t=p.begin("a.json","/a","Format","format")
            source.setText("{\"new\":true}", true)
            assertFalse(p.accept(t,"{\"old\":true}","a.json","/a"))
            assertTrue(p.invalidateIfStale("a.json","/a"))
            val old=p.begin("a.json","/a","Format","format")
            val newer=p.begin("a.json","/a","Compress","compress")
            assertFalse(p.accept(old,"old","a.json","/a"))
            assertFalse(p.accept(newer,"wrong root","a.json","/other"))
            assertTrue(p.accept(newer,"{\"new\":true}","a.json","/a"))
            assertNull(p.apply("b.json","/a"))
            assertEquals("{\"new\":true}",source.text)
        }
    }
}

