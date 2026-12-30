package com.rememberber.mootool.next.compose.features.messageboard
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.*
import com.rememberber.mootool.next.compose.features.color.ColorBoardScreen
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*
class BoardColorPrecisionWorkflowTest {
 @OptIn(ExperimentalTestApi::class)
 @Test fun nativeColorContrastAndBoardPreviewCompactAndWide(){
   for(width in listOf(560,960)) {
     val root=createTempDirectory("board-color-precision-")
     val dirs=AppPaths.resolve(root.resolve("profile").toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
     val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
     val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
     try {
       val color=container.sessionManager.colorSession();color.primary=RgbColor(0,0,0);color.secondary=RgbColor(255,255,255)
       runDesktopComposeUiTest(width=width,height=650){
         setContent{AppMooTheme(container,true){ColorBoardScreen(container,false)}};waitForIdle()
         onNodeWithTag("color-contrast").assertExists().assertTextContains("21.00:1",substring=true)
         onNodeWithText("Invert").assertIsDisplayed().performClick();waitForIdle()
         assertEquals(RgbColor(255,255,255),color.primary)
         onNodeWithTag("color-contrast").assertTextContains("1.00:1",substring=true)
       }
       val board=container.sessionManager.messageBoardSession();board.message="Synthetic board\n"+"你".repeat(60)
       runDesktopComposeUiTest(width=width,height=650){
         setContent{AppMooTheme(container,true){MessageBoardScreen(container,false)}};waitForIdle()
         onNodeWithTag("message-board-stage").assertIsDisplayed()
         onNodeWithText("Present").assertIsDisplayed()
       }
       var exit=false
       runDesktopComposeUiTest(width=width,height=650){
         setContent{AppMooTheme(container,true){StagePanel(container,board,Modifier.fillMaxSize(),true,{}, {exit=true})}};waitForIdle()
         onNodeWithTag("message-board-exit").assertIsDisplayed().performClick();assertTrue(exit)
       }
     } finally { container.close();root.toFile().deleteRecursively() }
   }
 }
}
