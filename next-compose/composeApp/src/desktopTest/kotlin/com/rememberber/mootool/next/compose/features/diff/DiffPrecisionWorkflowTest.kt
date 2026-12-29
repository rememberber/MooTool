package com.rememberber.mootool.next.compose.features.diff

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.DiffEngine
import com.rememberber.mootool.next.compose.sessions.DiffSession
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class DiffPrecisionWorkflowTest {
    @Test fun `a stale compare cannot replace the new result`() {
        val session=DiffSession();val old=session.beginCompare();session.left="new source";session.cancelCompare();val current=session.beginCompare()
        assertFalse(session.accept(old,DiffEngine.compare(old.left,old.right,old.ignoreWhitespace)))
        assertTrue(session.busy);assertTrue(session.accept(current,DiffEngine.compare(current.left,current.right,current.ignoreWhitespace)))
        assertTrue(session.isResultCurrent())
    }
    @OptIn(ExperimentalTestApi::class)
    @Test fun actualDiffKeepsBothInputsAndUpdatesAtNarrowAndWideWidths(){
        for(width in listOf(960,560)){
            val root=createTempDirectory("diff-precision-ui-");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
            val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
            val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
            try {
                val session=container.sessionManager.diffSession();session.left="left 🚀";session.right="right 🚁"
                runDesktopComposeUiTest(width=width,height=650){
                    setContent { AppMooTheme(container,true){TextDiffScreen(container,false)} };waitForIdle()
                    val left=onNodeWithTag("diff-left",useUnmergedTree=true);val right=onNodeWithTag("diff-right",useUnmergedTree=true)
                    left.assertIsDisplayed();right.assertIsDisplayed()
                    val a=left.fetchSemanticsNode().boundsInRoot;val b=right.fetchSemanticsNode().boundsInRoot
                    if(width>=620) assertTrue(b.left>a.right) else assertTrue(b.top>=a.bottom)
                    onNodeWithText(container.t("diff.compare")).performClick()
                    waitUntil(timeoutMillis=10_000){session.isResultCurrent()};assertEquals("left 🚀",session.left);assertEquals("right 🚁",session.right)
                    left.performTextReplacement("right 🚁");waitForIdle()
                    onNodeWithText(container.t("diff.compare")).performClick()
                    waitUntil(timeoutMillis=10_000){session.isResultCurrent() && session.result.segments.isEmpty()}
                    assertEquals("right 🚁",session.left);assertEquals("right 🚁",session.right)
                }
            }finally{container.close();root.toFile().deleteRecursively()}
        }
    }
}
