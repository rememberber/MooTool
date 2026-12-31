package com.rememberber.mootool.next.compose.editor

import org.fife.ui.rsyntaxtextarea.RSyntaxTextArea
import org.fife.ui.rsyntaxtextarea.SyntaxConstants
import javax.swing.SwingUtilities
import javax.swing.event.DocumentEvent
import javax.swing.event.DocumentListener
import kotlin.test.*

class WholeLineLoadDocumentTest {
    @Test fun largeWholeLineKeepsDocumentGeometryTokensListenersAndUndo() {
        val text = (0 until 6_000).joinToString(",", "[", "]") { n ->
            """{"id":$n,"text":"中文 日本語 🚀 repeated value $n"}"""
        }
        assertTrue(text.length >= 256 * 1024)
        SwingUtilities.invokeAndWait {
            val buffer = EditorBuffer("existing", SyntaxConstants.SYNTAX_STYLE_JSON)
            val doc = buffer.document
            val area = buffer.area
            val reference = RSyntaxTextArea("existing").apply {
                syntaxEditingStyle = SyntaxConstants.SYNTAX_STYLE_JSON
                isCodeFoldingEnabled = true; tabSize = 2; antiAliasingEnabled = true
                markOccurrences = true; isAutoIndentEnabled = true
                font = area.font
            }
            var inserts = 0; var removals = 0; var changes = 0; var userEdits = 0
            val listener = object : DocumentListener {
                override fun insertUpdate(e: DocumentEvent) { inserts++ }
                override fun removeUpdate(e: DocumentEvent) { removals++ }
                override fun changedUpdate(e: DocumentEvent) { changes++ }
            }
            doc.addDocumentListener(listener);buffer.onUserDocumentChange = { userEdits++ }
            buffer.setText(text,false);reference.text = text
            assertSame(doc,buffer.document);assertEquals(text,buffer.text)
            assertEquals(1,inserts);assertEquals(1,removals);assertEquals(0,userEdits)
            assertFalse(buffer.canUndo());assertEquals(reference.preferredSize,area.preferredSize)
            fun tokens(a:RSyntaxTextArea):List<Pair<Int,Int>> = buildList {
                var token=a.getTokenListForLine(0)
                while(token!=null && token.isPaintable) { add(token.type to token.length());token=token.nextToken }
            }
            assertEquals(tokens(reference),tokens(area))
            area.setSize(area.preferredSize); reference.setSize(reference.preferredSize)
            for(offset in listOf(0,1,128,text.length/2,text.length-1,text.length)) {
                assertEquals(assertNotNull(reference.modelToView2D(offset)),assertNotNull(area.modelToView2D(offset)))
            }
            buffer.select(0,text.length);assertEquals(text,area.selectedText)
            buffer.setText("replacement",true);buffer.undo();assertEquals(text,buffer.text)
            buffer.redo();assertEquals("replacement",buffer.text)
            val priorChanges=changes
            doc.insertString(doc.length," user",null);assertTrue(changes>priorChanges,"Ordinary syntax change notification retained")
            doc.insertString(doc.length,"\nnext",null);assertTrue(userEdits>0)
            assertEquals(2,area.lineCount);assertSame(doc,buffer.document)
        }
    }
}
