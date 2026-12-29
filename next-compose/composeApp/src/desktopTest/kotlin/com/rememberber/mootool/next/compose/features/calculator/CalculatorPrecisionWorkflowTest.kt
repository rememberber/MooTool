package com.rememberber.mootool.next.compose.features.calculator

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.CalculatorHistoryMetadata
import com.rememberber.mootool.next.compose.domain.CalculatorHistoryRestore
import com.rememberber.mootool.next.compose.model.HistoryRecord
import com.rememberber.mootool.next.compose.sessions.CalculatorSession
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class CalculatorPrecisionWorkflowTest {
    @Test fun `stale operations do not replace newer operands and history restores typed operation`() {
        val session=CalculatorSession();val old=assertNotNull(session.begin());session.hex="00";session.invalidate();val now=assertNotNull(session.begin());assertFalse(session.finish(old));assertTrue(session.finish(now))
        CalculatorHistoryRestore.apply(session,HistoryRecord(toolId="calculator",operation="HEX to DEC",summary="HEX to DEC",input="ff",output="255",options=CalculatorHistoryMetadata.encode("hexToDec"),createdAt=""))
        assertEquals("ff",session.hex);assertEquals("255",session.decimal);assertEquals("255",session.result)
        assertEquals("2 * (3 + 4)",session.expression)
    }
    @OptIn(ExperimentalTestApi::class)
    @Test fun actualCalculatorShowsExactLargeIntegerAndKeepsExpression(){
        for(width in listOf(960,560)){
            val root=createTempDirectory("calculator-precision-ui-");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
            val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
            val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
            try{
                val session=container.sessionManager.calculatorSession();session.expression="9007199254740993 + 1"
                runDesktopComposeUiTest(width=width,height=650){
                    setContent{AppMooTheme(container,true){CalculatorScreen(container,false)}};waitForIdle()
                    val expression=onNodeWithTag("calculator-expression",useUnmergedTree=true);expression.assertIsDisplayed();onNodeWithTag("calculator-evaluate").performClick()
                    waitUntil(timeoutMillis=10_000){session.result=="9007199254740994"};waitForIdle();onNodeWithTag("calculator-result").assertIsDisplayed();assertEquals("9007199254740993 + 1",session.expression)
                    expression.performTextReplacement("1 / 0");waitForIdle();onNodeWithTag("calculator-evaluate").performClick();waitUntil(timeoutMillis=10_000){!session.busy && session.error.isNotEmpty()};assertEquals("9007199254740994",session.result);assertEquals("1 / 0",session.expression)
                }
            }finally{container.close();root.toFile().deleteRecursively()}
        }
    }
}
