package com.rememberber.mootool.next.compose.editor
import com.rememberber.mootool.next.compose.ui.theme.editorPalette
import com.rememberber.mootool.next.compose.ui.theme.resolveMooColors
import javax.swing.SwingUtilities
import kotlin.system.measureNanoTime
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertSame
import kotlin.test.assertNotSame
import kotlin.test.assertTrue
import kotlin.test.assertFalse
import org.fife.ui.rsyntaxtextarea.SyntaxConstants
import javax.swing.plaf.basic.BasicScrollBarUI
import org.fife.ui.rsyntaxtextarea.TokenTypes
import com.rememberber.mootool.next.compose.ui.theme.toAwtColor
class P7EditorThemePerformanceTest {
    @Test fun repeatedIdenticalThemeOnLargeDocument() {
        val json=(0 until 20_000).joinToString(",","[","]") { n ->
            """{"id":$n,"exact":9007199254740993,"text":"中文 日本語 🚀 sample $n"}"""
        }
        SwingUtilities.invokeAndWait {
            val editor=EditorBuffer("")
            val palette=editorPalette(true,resolveMooColors(true,"precision","blue"))
            editor.applyTheme(true,"Monospaced",14,false,palette)
            editor.setText(json,false)
            editor.area.setSize(960,600)
            val initialScheme=editor.area.syntaxScheme
            editor.select(8,23)
            val before=editor.snapshot()
            val beforeUndo=editor.canUndo()
            val values=(0..2).map {
                val theme=measureNanoTime { editor.applyTheme(true,"Monospaced",14,false,palette.copy()) }/1e6
                val geometry=measureNanoTime { editor.area.preferredSize }/1e6
                assertSame(initialScheme,editor.area.syntaxScheme,"Equal resolved palette must not rebuild syntax scheme")
                theme to geometry
            }
            println("P7_REPEAT_THEME_MS "+values.joinToString(",") { "${it.first}/${it.second}" })
            assertEquals(before,editor.snapshot())
            assertEquals(beforeUndo,editor.canUndo())
            assertEquals(json,editor.text)
            assertEquals(SyntaxConstants.SYNTAX_STYLE_JSON,editor.area.syntaxEditingStyle)
            assertEquals(palette.string.toAwtColor(),editor.area.syntaxScheme.getStyle(TokenTypes.LITERAL_STRING_DOUBLE_QUOTE).foreground)
            // Real settings changes still reapply colors and metrics, including
            // when a new Swing UI delegate was installed after detaching.
            val light=editorPalette(false,resolveMooColors(false,"precision","blue"))
            editor.applyTheme(false,"Monospaced",15,false,light)
            val newScheme=editor.area.syntaxScheme
            assertNotSame(initialScheme,newScheme)
            assertEquals(light.string.toAwtColor(),newScheme.getStyle(TokenTypes.LITERAL_STRING_DOUBLE_QUOTE).foreground)
            assertEquals(15,editor.area.font.size)
            editor.applyTheme(false,"Monospaced",15,false,light.copy())
            assertSame(newScheme,editor.area.syntaxScheme)
            assertEquals(before.selectionStart,editor.area.selectionStart)
            assertEquals(before.selectionEnd,editor.area.selectionEnd)
            assertEquals(json,editor.text)
        }
    }

    @Test fun changedWrapSyntaxAndNativeUiInvalidateThemeValueCache() {
        SwingUtilities.invokeAndWait {
            val editor=EditorBuffer("{\"key\": [1,2,3]}\n")
            val palette=editorPalette(true,resolveMooColors(true,"precision","blue"))
            editor.applyTheme(true,"Monospaced",14,false,palette)
            val first=editor.area.syntaxScheme
            editor.applyTheme(true,"Monospaced",14,false,palette.copy())
            assertSame(first,editor.area.syntaxScheme)
            editor.applyTheme(true,"Monospaced",14,true,palette,1.5)
            assertTrue(editor.area.lineWrap)
            assertEquals(1.5f,editor.area.lineHeightMultiplier)
            val wrapped=editor.area.syntaxScheme
            assertNotSame(first,wrapped)
            editor.applySyntax(SyntaxConstants.SYNTAX_STYLE_JAVA)
            editor.applyTheme(true,"Monospaced",14,true,palette,1.5)
            assertEquals(SyntaxConstants.SYNTAX_STYLE_JAVA,editor.area.syntaxEditingStyle)
            val javaScheme=editor.area.syntaxScheme
            assertNotSame(wrapped,javaScheme)
            // RTextArea's final setUI retains its delegate and reinstalls
            // its defaults. Even if it does not emit a UI event, verify the
            // requested colors and repair a real native scrollbar change.
            editor.area.updateUI()
            editor.area.background=java.awt.Color.PINK
            editor.scrollPane.verticalScrollBar.setUI(BasicScrollBarUI())
            assertFalse(editor.scrollPane.verticalScrollBar.ui is PrecisionScrollBarUI)
            editor.applyTheme(true,"Monospaced",14,true,palette,1.5)
            assertNotSame(javaScheme,editor.area.syntaxScheme)
            assertEquals(palette.background.toAwtColor(),editor.area.background)
            assertTrue(editor.scrollPane.verticalScrollBar.ui is PrecisionScrollBarUI)
            assertTrue(editor.area.lineWrap)
            editor.applyTheme(true,"Monospaced",14,false,palette,1.0)
            assertFalse(editor.area.lineWrap)
            assertEquals(1f,editor.area.lineHeightMultiplier)
            assertEquals("{\"key\": [1,2,3]}\n",editor.text)
        }
    }
}
