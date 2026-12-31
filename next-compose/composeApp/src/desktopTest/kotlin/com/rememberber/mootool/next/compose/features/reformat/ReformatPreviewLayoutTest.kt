package com.rememberber.mootool.next.compose.features.reformat

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.graphics.toAwtImage
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.ReformatType
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import java.io.File
import javax.imageio.ImageIO
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class ReformatPreviewLayoutTest {
    @OptIn(ExperimentalTestApi::class)
    @Test fun actualFormatterKeepsSourceAndStacksAtNarrowWidths() {
        for (width in listOf(960, 560)) {
            val root = createTempDirectory("format-preview-ui-")
            val dirs = AppPaths.resolve(root.toString()).also { it.ensureCreated() }
            val repo = SettingsRepository(dirs)
            val initial = repo.load()
            repo.save(initial.copy(general = initial.general.copy(language = "en-US", autoCheckUpdates = false, autoDownloadUpdates = false, trayEnabled = false, legacyMigrationHintDismissed = true), appearance = initial.appearance.copy(interfaceStyle = "precision", theme = "dark", accentColor = "yellow")))
            val db = AppDatabase(dirs)
            val container = AppContainer(dirs, repo, db, HistoryRepository(db), LegacyMigrationRowRepository(db), SessionStore(db))
            try {
                val session = container.sessionManager.reformatSession()
                val original = "class Demo{int n=42;}"
                session.type = ReformatType.Java
                session.text = original
                runDesktopComposeUiTest(width = width, height = 650) {
                    setContent { AppMooTheme(container, true) { ReformatScreen(container, false) } }
                    waitForIdle()
                    val source = onNodeWithTag("format-source", useUnmergedTree = true)
                    val result = onNodeWithTag("format-result", useUnmergedTree = true)
                    source.assertIsDisplayed(); result.assertIsDisplayed()
                    onNodeWithText(container.t("reformat.format")).performClick()
                    waitUntil(timeoutMillis = 10_000) { session.textResult.contains("n = 42") }
                    waitForIdle()
                    assertEquals(original, session.text)
                    assertTrue(session.textResult.contains("n = 42"))
                    assertNotNull(source.fetchSemanticsNode().config.getOrNull(SemanticsActions.SetText))
                    assertNull(result.fetchSemanticsNode().config.getOrNull(SemanticsActions.SetText))
                    val a = source.fetchSemanticsNode().boundsInRoot; val b = result.fetchSemanticsNode().boundsInRoot
                    if (width >= 600) assertTrue(b.left > a.right) else assertTrue(b.top > a.bottom)
                    val captures = System.getenv("PRECISION_COMPOSE_P3_CAPTURES").orEmpty()
                    if (captures.isNotBlank()) {
                        val dir = File(captures).also { it.mkdirs() }
                        assertTrue(ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", File(dir, "formatter-$width.png")))
                    }
                    source.performTextReplacement("class Bad {")
                    waitForIdle()
                    assertEquals("", session.textResult)
                    onNodeWithText(container.t("reformat.format")).performClick()
                    waitUntil(timeoutMillis = 10_000) { session.error.isNotBlank() }
                    assertEquals("class Bad {", session.text)
                    assertEquals("", session.textResult)
                }
            } finally { container.close(); root.toFile().deleteRecursively() }
        }
    }
}
