package com.rememberber.mootool.next.compose.features.cron

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.sessions.CronSession
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class CronPrecisionWorkflowTest {
    @Test fun `timezone and expression edits invalidate prior schedule`() {
        val session=CronSession();val old=assertNotNull(session.begin("en-US"));session.zone="Asia/Tokyo";assertFalse(session.finish(old));assertTrue(session.runs.isEmpty())
        val current=assertNotNull(session.begin("en-US"));assertTrue(session.finish(current))
    }
    @OptIn(ExperimentalTestApi::class)
    @Test fun actualCronPreviewShowsRunsAndRejectsStaleSchedule(){
        for(width in listOf(960,560)){
            val root=createTempDirectory("cron-precision-ui-");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
            val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
            val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
            try{
                val session=container.sessionManager.cronSession();session.zone="UTC";session.expression="0 */5 * * * ?"
                runDesktopComposeUiTest(width=width,height=650){
                    setContent{AppMooTheme(container,true){CronScreen(container,false)}};waitForIdle()
                    val source=onNodeWithTag("cron-expression",useUnmergedTree=true);source.assertIsDisplayed();onNodeWithTag("cron-run").performClick()
                    waitUntil(timeoutMillis=10_000){session.runs.size==10};waitForIdle();assertEquals("0 */5 * * * ?",session.expression);onNodeWithText(session.runs.first()).assertIsDisplayed()
                    source.performTextReplacement("bad cron");waitForIdle();assertTrue(session.runs.isEmpty());onNodeWithTag("cron-run").performClick()
                    waitUntil(timeoutMillis=10_000){!session.busy && session.error.isNotEmpty()};assertEquals("bad cron",session.expression)
                }
            }finally{container.close();root.toFile().deleteRecursively()}
        }
    }
}
