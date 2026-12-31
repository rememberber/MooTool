package com.rememberber.mootool.next.compose.features.ua

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.UaEngine
import com.rememberber.mootool.next.compose.sessions.UaSession
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class UaPrecisionWorkflowTest {
    @Test fun `source changes invalidate prior parse`() {
        val session=UaSession(); val request=assertNotNull(session.begin());session.source="changed";assertFalse(session.finish(request));assertNull(session.result)
    }
    @OptIn(ExperimentalTestApi::class)
    @Test fun actualUaParserPreservesSourceAndClearsStaleResult(){
        for(width in listOf(960,560)){
            val root=createTempDirectory("ua-precision-ui-");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
            val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
            val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
            try{
                val session=container.sessionManager.uaSession();val original=UaEngine.presets[3].second;session.source=original
                runDesktopComposeUiTest(width=width,height=650){
                    setContent{AppMooTheme(container,true){UaParseScreen(container,false)}};waitForIdle()
                    val input=onNodeWithTag("ua-source",useUnmergedTree=true);input.assertIsDisplayed();onNodeWithText(container.t("ua.parse")).performClick()
                    waitUntil(timeoutMillis=10_000){session.result?.engine=="WebKit"};assertEquals(original,session.source)
                    waitForIdle();onNodeWithText("WebKit").assertExists()
                    input.performTextReplacement("unknown-agent");waitForIdle();assertNull(session.result)
                    onNodeWithText(container.t("ua.parse")).performClick();waitUntil(timeoutMillis=10_000){session.result!=null};assertEquals(UaEngine.UNKNOWN,session.result!!.deviceType)
                }
            }finally{container.close();root.toFile().deleteRecursively()}
        }
    }
}
