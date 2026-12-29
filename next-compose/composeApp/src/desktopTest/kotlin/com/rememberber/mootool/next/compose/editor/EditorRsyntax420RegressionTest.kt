package com.rememberber.mootool.next.compose.editor

import java.awt.image.BufferedImage
import javax.swing.JFrame
import javax.swing.SwingUtilities
import org.fife.ui.rsyntaxtextarea.SyntaxConstants
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class EditorRsyntax420RegressionTest {
    @Test fun crlfPastedIntoActualSyntaxEditorRemainsUsable() {
        SwingUtilities.invokeAndWait {
            val original = "class Hello {\r\n  String name = \"你好\uD83D\uDE00\";\r\n}\r\n"
            val editor = EditorBuffer("", SyntaxConstants.SYNTAX_STYLE_JAVA)
            // This inserts the raw content into Swing's document (same atomic
            // edit path as applying a transform), instead of normalizing via file IO.
            editor.setText(original, recordUndo = true)
            val area = editor.area
            editor.applyTheme(false, "Monospaced", 14, true)
            withEditorWindow(editor) {
                assertEquals(original, editor.text)
                for (line in 0 until area.lineCount) {
                    assertNotNull(area.getTokenListForLine(line))
                }
                paint(editor)
                editor.select(0, original.length)
                assertEquals(original, area.selectedText)
                editor.undo()
                assertEquals("", editor.text)
                editor.redo()
                assertEquals(original, editor.text)
            }
        }
    }

    @Test fun wrappedLongJsonTokenMapsCaretAndPaints() {
        SwingUtilities.invokeAndWait {
            val text = "{\"base64\":\"" + "0123456789".repeat(12_000) + "\"}"
            val editor = EditorBuffer(text, SyntaxConstants.SYNTAX_STYLE_JSON)
            editor.applyTheme(true, "Monospaced", 14, true)
            val area = editor.area
            withEditorWindow(editor) {
                val end = text.length - 5
                val rectangle = assertNotNull(area.modelToView2D(end))
                assertTrue(rectangle.y > area.lineHeight)
                val offset = area.viewToModel2D(java.awt.geom.Point2D.Double(rectangle.x, rectangle.y + rectangle.height / 2))
                assertTrue(kotlin.math.abs(offset - end) <= 1, "Expected caret near $end, got $offset")
                area.caretPosition = end
                editor.select(0, text.length)
                assertEquals(text, area.selectedText)
                paint(editor)
            }
        }
    }
    // RSyntaxTextArea 4.2 obtains the peer's Graphics2D for antialiasing.
    // Realize the normal editor scroll pane rather than painting a peerless
    // component, which is not a supported use of the library on the desktop.
    private fun withEditorWindow(editor: EditorBuffer, test: () -> Unit) {
        val frame = JFrame("next-compose-rsyntax-4.2-regression")
        try {
            frame.focusableWindowState = false
            frame.isUndecorated = true
            frame.contentPane.add(editor.scrollPane)
            frame.setSize(480, 320)
            frame.isVisible = true
            frame.validate()
            test()
        } finally {
            frame.dispose()
        }
    }

    private fun paint(editor: EditorBuffer) {
        val canvas = BufferedImage(480, 320, BufferedImage.TYPE_INT_ARGB)
        val graphics = canvas.createGraphics()
        try {
            editor.scrollPane.paint(graphics)
        } finally {
            graphics.dispose()
        }
    }
}
