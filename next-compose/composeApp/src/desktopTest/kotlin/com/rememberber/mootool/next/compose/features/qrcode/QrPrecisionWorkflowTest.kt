package com.rememberber.mootool.next.compose.features.qrcode
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.*
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*
class QrPrecisionWorkflowTest {
 @OptIn(ExperimentalTestApi::class)
 @Test fun actualGenerateAtTwoWidthsAndInvalidateStalePreview(){
  for(width in listOf(960,560)){
   val root=createTempDirectory("qr-precision-")
   val dirs=AppPaths.resolve(root.resolve("profile").toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
   val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
   val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
   try{
    val session=container.sessionManager.qrSession()
    runDesktopComposeUiTest(width=width,height=650){
      setContent{AppMooTheme(container,true){QrCodeScreen(container,false)}};waitForIdle()
      onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag("qr-content")),useUnmergedTree=true).performTextReplacement("https://example.invalid/local")
      onNodeWithTag("qr-generate").assertIsDisplayed().performClick()
      waitUntil(timeoutMillis=8000){!session.busy&&session.pngBytes!=null};waitForIdle()
      assertEquals("https://example.invalid/local",QrEngine.decodePng(assertNotNull(session.pngBytes)))
      onNodeWithTag("qr-save").assertIsEnabled()
      onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag("qr-content")),useUnmergedTree=true).performTextReplacement("edited")
      waitForIdle();assertNull(session.pngBytes);onNodeWithTag("qr-save").assertIsNotEnabled()
      onNodeWithText("Recognize").performClick();waitForIdle()
      runOnIdle { session.recognitionName="synthetic.png"; session.recognitionBytes=QrEngine.generatePng("https://example.invalid/inert",240,QrErrorCorrection.M) }
      onNodeWithTag("qr-recognize").assertIsDisplayed().performClick()
      waitUntil(timeoutMillis=8000){!session.busy&&session.recognitionResult.isNotBlank()};waitForIdle()
      assertEquals("https://example.invalid/inert",session.recognitionResult)
      onNode(hasSetTextAction() and hasAnyAncestor(hasTestTag("qr-recognition-result")),useUnmergedTree=true).assertTextContains("https://example.invalid/inert")
    }
   }finally{container.close();root.toFile().deleteRecursively()}
  }
 }
}
