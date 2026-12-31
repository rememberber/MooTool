package com.rememberber.mootool.next.compose.features.encode

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.*
import com.rememberber.mootool.next.compose.sessions.EncodeSession
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class EncodePrecisionWorkflowTest {
    @Test fun `changing either pane and options rejects late results`() {
        val session=EncodeSession().apply { tab=EncodeTab.Ascii; setLeft("old") }
        val old=assertNotNull(session.begin(true)); session.setRight("target edit")
        val now=assertNotNull(session.begin(true))
        assertFalse(session.finish(old)); assertTrue(session.busy)
        session.asciiFormat=AsciiFormat.Hex; assertFalse(session.finish(now)); assertFalse(session.busy)
        assertEquals("target edit",session.right())
    }
    @OptIn(ExperimentalTestApi::class)
    @Test fun actualHexCodePointConversionIsBidirectionalAndResponsive() {
        for(width in listOf(960,560)) {
            val root=createTempDirectory("encode-precision-ui-")
            val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()}; val repo=SettingsRepository(dirs)
            val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
            val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
            try {
                val session=container.sessionManager.encodeSession();session.tab=EncodeTab.Ascii;session.asciiFormat=AsciiFormat.Hex;session.setRight("41")
                runDesktopComposeUiTest(width=width,height=650){
                    setContent { AppMooTheme(container,true){EncodeScreen(container,false)} };waitForIdle()
                    val left=onNodeWithTag("encode-left",useUnmergedTree=true);val right=onNodeWithTag("encode-right",useUnmergedTree=true)
                    left.assertIsDisplayed();right.assertIsDisplayed()
                    val a=left.fetchSemanticsNode().boundsInRoot;val b=right.fetchSemanticsNode().boundsInRoot
                    if(width>=620) assertTrue(b.left > a.right) else assertTrue(b.top > a.bottom)
                    onNodeWithText(container.t("encode.fromAscii")).performClick()
                    waitUntil(timeoutMillis=10_000){session.left()=="A"};assertEquals("41",session.right())
                    left.performTextReplacement("🚀");waitForIdle()
                    onNodeWithText(container.t("encode.toAscii")).performClick()
                    waitUntil(timeoutMillis=10_000){session.right()=="1F680"};assertEquals("🚀",session.left())
                }
            }finally{container.close();root.toFile().deleteRecursively()}
        }
    }
}
