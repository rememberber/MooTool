package com.rememberber.mootool.next.compose.features.time

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.TimestampUnit
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class TimePrecisionWorkflowTest {
    @OptIn(ExperimentalTestApi::class)
    @Test fun actualMillisConversionAndZoneChoiceDoNotOverwriteInputs(){
        for(width in listOf(960,560)){
            val root=createTempDirectory("time-precision-ui-");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
            val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
            val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
            try{
                val session=container.sessionManager.timeSession();session.zone="UTC";session.unit=TimestampUnit.Millisecond;session.timestamp="-1";session.localTime="old"
                runDesktopComposeUiTest(width=width,height=650){
                    setContent{AppMooTheme(container,true){TimeConvertScreen(container,false,false)}};waitForIdle()
                    onNodeWithText(container.t("time.toLocal")).performScrollTo().performClick();waitForIdle();assertEquals("1969-12-31 23:59:59.999",session.localTime);assertEquals("-1",session.timestamp)
                    onNodeWithText(container.t("time.toTimestamp")).performScrollTo().performClick();waitForIdle();assertEquals("-1",session.timestamp)
                    onNodeWithTag("time-zone-America-New_York").performScrollTo().performClick();waitForIdle();assertEquals("America/New_York",session.zone);assertEquals("-1",session.timestamp);assertEquals("1969-12-31 23:59:59.999",session.localTime)
                    val local=onNodeWithTag("time-local",useUnmergedTree=true);local.performScrollTo().performTextReplacement("2024-03-10 02:30:00");waitForIdle();onNodeWithText(container.t("time.toTimestamp")).performScrollTo().performClick();waitForIdle();assertTrue(session.error.isNotEmpty());assertEquals("-1",session.timestamp)
                }
            }finally{container.close();root.toFile().deleteRecursively()}
        }
    }
}
