package com.rememberber.mootool.next.compose.editor

import com.rememberber.mootool.next.compose.ui.theme.editorPalette
import com.rememberber.mootool.next.compose.ui.theme.resolveMooColors
import com.rememberber.mootool.next.compose.ui.theme.toAwtColor
import javax.swing.SwingUtilities
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import org.fife.ui.rsyntaxtextarea.TokenTypes

class EditorThemeTest {
    @Test
    fun applyThemeUsesWorkspaceAndSyntaxTokens() {
        val colors = resolveMooColors(false, "hero", "blue", unifiedBackground = false)
        val palette = editorPalette(false, colors)
        val buffer = EditorBuffer("{ \"a\": 1 }")
        buffer.applyTheme(false, "Monospaced", 14, false, palette)
        assertEquals(palette.background.toAwtColor().rgb, buffer.area.background.rgb)
        assertEquals(palette.foreground.toAwtColor().rgb, buffer.area.foreground.rgb)
        assertEquals(palette.string.toAwtColor().rgb, buffer.area.syntaxScheme.getStyle(TokenTypes.LITERAL_STRING_DOUBLE_QUOTE).foreground.rgb)
        assertEquals(palette.number.toAwtColor().rgb, buffer.area.syntaxScheme.getStyle(TokenTypes.LITERAL_NUMBER_DECIMAL_INT).foreground.rgb)
    }

    @Test
    fun lineSpacingMultiplierIncreasesRstaLineHeight() {
        SwingUtilities.invokeAndWait {
            val buffer = EditorBuffer("a\nb")
            for (wrap in listOf(true, false)) {
                buffer.applyTheme(false, "Monospaced", 14, wrap, lineSpacing = 1.0)
                val compact = buffer.area.actualLineHeight
                assertTrue(compact > 0)
                assertEquals(compact, buffer.area.lineHeight)
                repeat(3) {
                    buffer.applyTheme(false, "Monospaced", 14, wrap, lineSpacing = 2.0)
                    assertEquals(2.0f, buffer.area.lineHeightMultiplier)
                    assertEquals(compact * 2, buffer.area.lineHeight)
                    assertEquals(compact, buffer.area.actualLineHeight)
                }
                buffer.applyTheme(false, "Monospaced", 14, wrap, lineSpacing = 1.0)
                assertEquals(1.0f, buffer.area.lineHeightMultiplier)
                assertEquals(compact, buffer.area.lineHeight)
                assertEquals("a\nb", buffer.text)
            }
        }
    }
}
