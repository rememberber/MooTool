package com.rememberber.mootool.next.compose.features.regex

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.RegexOptions
import com.rememberber.mootool.next.compose.sessions.RegexSession
import com.rememberber.mootool.next.compose.services.RegexWorkerClient
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class RegexPrecisionWorkflowTest {
    @Test fun `pre-start cancel never launches a stale worker and subsequent match is accepted`() {
        val session=RegexSession();val request=assertNotNull(session.begin());session.cancelRequest();val client=RegexWorkerClient()
        val result=client.match(request.pattern,request.source,request.options,cancelledByCaller={request.cancelled.get()})
        assertEquals("cancelled",result.code);assertFalse(session.finish(request));assertTrue(client.match("a+","aaa",RegexOptions()).ok)
    }
    @OptIn(ExperimentalTestApi::class)
    @Test fun actualRegexWorkerResultsClearOnEditsAcrossWidths(){
        for(width in listOf(960,500)){
            val root=createTempDirectory("regex-precision-ui-");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
            val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
            val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
            try{
                val session=container.sessionManager.regexSession();session.pattern="a+";session.source="aaa b a"
                runDesktopComposeUiTest(width=width,height=650){
                    setContent{AppMooTheme(container,true){RegexScreen(container,false)}};waitForIdle()
                    val source=onNodeWithTag("regex-source",useUnmergedTree=true);val pattern=onNodeWithTag("regex-pattern",useUnmergedTree=true)
                    source.assertIsDisplayed();pattern.assertIsDisplayed();onNodeWithTag("regex-run").performClick()
                    waitUntil(timeoutMillis=10_000){!session.running && session.matches.size==2};assertEquals("aaa b a",session.source)
                    source.performTextReplacement("b");waitForIdle();assertTrue(session.matches.isEmpty());assertEquals("b",session.source)
                    pattern.performTextReplacement("[");waitForIdle();onNodeWithTag("regex-run").performClick()
                    waitUntil(timeoutMillis=10_000){!session.running && session.error.isNotBlank()};assertTrue(session.matches.isEmpty());assertEquals("[",session.pattern)
                }
            }finally{container.close();root.toFile().deleteRecursively()}
        }
    }
}
