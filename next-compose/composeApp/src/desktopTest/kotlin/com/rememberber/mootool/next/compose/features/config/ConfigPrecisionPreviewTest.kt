package com.rememberber.mootool.next.compose.features.config

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class ConfigPrecisionPreviewTest {
    @OptIn(ExperimentalTestApi::class)
    @Test fun actualYamlPreviewPreservesSourceAndRejectsSyntaxAtNarrowAndWide() {
        for (width in listOf(960, 560)) {
            val root = createTempDirectory("config-preview-ui-")
            val dirs = AppPaths.resolve(root.toString()).also { it.ensureCreated() }
            val repo = SettingsRepository(dirs)
            val initial = repo.load()
            repo.save(initial.copy(general = initial.general.copy(language = "en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
            val db=AppDatabase(dirs)
            val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
            try {
                val session=container.sessionManager.configSession()
                val original="a: {b: 1}"
                session.tab="validate"; session.validateSource=original
                runDesktopComposeUiTest(width=width,height=650) {
                    setContent { AppMooTheme(container,true) { ConfigConvertScreen(container,false) } }
                    waitForIdle()
                    val source=onNodeWithTag("config-validation-source",useUnmergedTree=true)
                    source.assertIsDisplayed()
                    onNodeWithText(container.t("config.format")).performClick()
                    waitUntil(timeoutMillis=10_000) { session.formattedResult.contains("b: 1") }
                    waitForIdle()
                    val result=onNodeWithTag("config-formatted-result",useUnmergedTree=true)
                    result.assertIsDisplayed()
                    assertNull(result.fetchSemanticsNode().config.getOrNull(SemanticsActions.SetText))
                    assertEquals(original,session.validateSource)
                    val a=source.fetchSemanticsNode().boundsInRoot; val b=result.fetchSemanticsNode().boundsInRoot
                    if(width>=620) assertTrue(b.left>a.right) else assertTrue(b.top>a.bottom)
                    source.performTextReplacement("a: [")
                    waitForIdle()
                    assertEquals("",session.formattedResult)
                    onNodeWithText(container.t("config.format")).performClick()
                    waitUntil(timeoutMillis=10_000) { session.error.isNotBlank() }
                    assertEquals("a: [",session.validateSource)
                    assertEquals("",session.formattedResult)
                }
            } finally { container.close(); root.toFile().deleteRecursively() }
        }
    }
}
