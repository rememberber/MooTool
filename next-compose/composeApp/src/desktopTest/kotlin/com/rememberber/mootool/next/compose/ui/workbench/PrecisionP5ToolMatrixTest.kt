package com.rememberber.mootool.next.compose.ui.workbench

import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.*
import com.rememberber.mootool.next.compose.features.http.HttpScreen
import com.rememberber.mootool.next.compose.features.host.HostScreen
import com.rememberber.mootool.next.compose.features.hardware.HardwareScreen
import com.rememberber.mootool.next.compose.features.net.NetScreen
import com.rememberber.mootool.next.compose.features.translation.TranslationScreen
import com.rememberber.mootool.next.compose.features.variables.VariablesScreen
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import java.io.File
import java.time.Instant
import javax.imageio.ImageIO
import kotlin.io.path.createTempDirectory
import kotlin.test.*

class PrecisionP5ToolMatrixTest {
 @OptIn(ExperimentalTestApi::class)
 @Test fun sixProductionScreensWithSyntheticDataAndConsent(){
  val tools=listOf("host","net","hardware","variables","translation","http")
  val env=EnvSnapshot(
   process=emptyList(),runtime=listOf(EnvEntry("SYNTHETIC_RUNTIME","fixture-runtime-private")),
   user=listOf(EnvEntry("SYNTHETIC_TOKEN","fixture-token-never-transmit")),system=emptyList(),
   userFile="fixture-user",systemFile="fixture-system",shellProfile="fixture-shell"
  )
  for(width in listOf(560,960,1440))for(language in listOf("zh-CN","en-US","ja-JP"))for(dark in listOf(true,false)){
   val root=createTempDirectory("p5-matrix-");val dirs=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
   val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language=language,autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme=if(dark)"dark" else "light",accentColor="yellow")))
   val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
   try{
    container.sessionManager.hostSession().apply{name="Synthetic hosts";content="# Fixture only\n127.0.0.1 localhost\n"}
    container.sessionManager.netSession().apply{ipv4Addresses="127.0.0.1";ipv6Addresses="::1";portScanTarget="127.0.0.1";portSpec="12345";output="Synthetic local fixture"}
    container.sessionManager.hardwareSession().apply{
     snapshot=HardwareSnapshot(Instant.parse("2026-12-30T08:00:00Z"),mapOf(
      HardwareTab.System to listOf(HardwareGroup("hardware.title",listOf(
       HardwareItem("hardware.title","Synthetic hardware"),HardwareItem("hardware.revealSerials","••••",true)))),
      HardwareTab.Memory to listOf(HardwareGroup("hardware.tab.memory",listOf(HardwareItem("hardware.title","Synthetic memory"))))
     ))
    }
    container.sessionManager.variablesSession().apply{scope=EnvDisplayScope.User;snapshot=env}
    container.sessionManager.translationSession().apply{source="Synthetic phrase";target=""}
    val route=mutableStateOf(tools.first())
    runDesktopComposeUiTest(width=width,height=if(width==1440)900 else 650){
     setContent{AppMooTheme(container,dark){when(route.value){
      "host"->HostScreen(container,false)
      "net"->NetScreen(container,false)
      "hardware"->HardwareScreen(container,false)
      "variables"->VariablesScreen(container,false){EnvWiringPresentation.SnapshotOutcome.Success(env)}
      "http"->HttpScreen(container,false)
      else->TranslationScreen(container,false)
     }}}
     for(tool in tools){
      runOnIdle{route.value=tool};waitForIdle()
      onAllNodesWithText(container.t("$tool.title")).onFirst().assertIsDisplayed()
      if(tool=="host"){
       // Save only the synthetic profile inside this isolated database; never
       // read or apply the machine's actual hosts file.
       onNodeWithText(container.t("common.save")).assertIsDisplayed().assertIsEnabled().performClick();waitForIdle()
       val session=container.sessionManager.hostSession()
       assertFalse(session.dirty);assertFalse(session.applyConfirm);assertFalse(session.applying)
       val saved=assertNotNull(container.hostProfiles.get(session.selectedId))
       assertEquals("Synthetic hosts",saved.name);assertEquals("# Fixture only\n127.0.0.1 localhost\n",saved.content)
      }
      if(tool=="hardware"){
       // Switch among synthetic snapshot sections without revealing serials,
       // collecting machine hardware or exporting anything.
       listOf("system","cpu","memory","storage","network").forEach { key ->
        onNodeWithContentDescription(container.t("hardware.tab.$key")).assertIsDisplayed().assertIsEnabled()
       }
       onNodeWithContentDescription(container.t("hardware.tab.memory")).performClick();waitForIdle()
       assertEquals(HardwareTab.Memory,container.sessionManager.hardwareSession().tab)
       assertTrue(container.sessionManager.hardwareSession().snapshot?.sections?.containsKey(HardwareTab.Memory)==true)
       onNodeWithText("Synthetic memory").assertIsDisplayed()
       assertFalse(container.sessionManager.hardwareSession().revealSensitive)
       onNodeWithContentDescription(container.t("hardware.tab.system")).assertIsDisplayed().performClick();waitForIdle()
       onNodeWithText("Synthetic hardware").assertIsDisplayed()
      }
      if(tool=="variables"){
       waitUntil(timeoutMillis=5000){onAllNodesWithText("SYNTHETIC_TOKEN").fetchSemanticsNodes().isNotEmpty()}
       onNodeWithText("SYNTHETIC_TOKEN").assertIsDisplayed();onNodeWithText("fixture-token-never-transmit").assertDoesNotExist()
       // Explicit reveal is only for this synthetic table; switching tabs
       // must reset it. Never invoke OS persistence/export handlers.
       if(width<1440) {
        onNodeWithText(container.t("json.action.overflow")).assertIsDisplayed().performClick();waitForIdle()
       }
       onNodeWithText(container.t("variables.revealValues")).assertIsDisplayed().performClick();waitForIdle()
       onNodeWithText("fixture-token-never-transmit").assertIsDisplayed()
       onNodeWithText(container.t("variables.tab.runtime")).assertIsDisplayed().performClick();waitForIdle()
       assertEquals(EnvTab.Runtime,container.sessionManager.variablesSession().tab)
       assertTrue(container.sessionManager.variablesSession().snapshot?.runtime?.any{it.key=="SYNTHETIC_RUNTIME"}==true)
       onNodeWithText("SYNTHETIC_RUNTIME").assertIsDisplayed();onNodeWithText("fixture-runtime-private").assertDoesNotExist()
       onNodeWithText(container.t("variables.tab.environment")).assertIsDisplayed().performClick();waitForIdle()
       onNodeWithText("SYNTHETIC_TOKEN").assertIsDisplayed();onNodeWithText("fixture-token-never-transmit").assertDoesNotExist()
      }
      if(tool=="net"){
       val scan=onNodeWithTag("net-port-scan",useUnmergedTree=true)
       scan.performScrollTo().assertIsDisplayed().assertIsEnabled().performClick();waitForIdle()
       onNodeWithText(container.t("net.confirmScan"),useUnmergedTree=true).assertIsDisplayed()
       onNode(hasText("127.0.0.1",substring=true) and hasText("12345",substring=true),useUnmergedTree=true).assertIsDisplayed()
       onNodeWithTag("net-confirm-cancel",useUnmergedTree=true).performClick();waitForIdle()
       onNodeWithText(container.t("net.confirmScan"),useUnmergedTree=true).assertDoesNotExist()
       assertNull(container.sessionManager.netSession().running)
       assertEquals("Synthetic local fixture",container.sessionManager.netSession().output)
      }
      if(tool=="http"){
       val url=onNodeWithTag("http-request-url",useUnmergedTree=true)
       url.assertIsDisplayed()
       onNodeWithTag("http-send",useUnmergedTree=true).assertIsDisplayed().assertIsNotEnabled()
       onNodeWithText(container.t("http.responseEmpty"),useUnmergedTree=true).assertIsDisplayed()
       if(width==560){
        onNodeWithTag("http-collection-toggle",useUnmergedTree=true).performClick();waitForIdle()
        onNodeWithTag("http-collection-save",useUnmergedTree=true).assertIsDisplayed()
        onNodeWithTag("http-collection-toggle",useUnmergedTree=true).performClick();waitForIdle();url.assertIsDisplayed()
       }else onNodeWithTag("http-collection-save",useUnmergedTree=true).assertIsDisplayed()
       assertFalse(container.sessionManager.httpSession().sending)
      }
      if(tool=="translation"){
       onNodeWithTag("translation-manual-send",useUnmergedTree=true).assertIsDisplayed().assertIsEnabled().performClick();waitForIdle()
       onNodeWithText(container.t("translation.providerConsent"),useUnmergedTree=true).assertIsDisplayed()
       onNodeWithTag("translation-confirm-send",useUnmergedTree=true).assertIsNotEnabled()
       onNodeWithTag("translation-consent-cancel",useUnmergedTree=true).performClick();waitForIdle()
       onNodeWithText(container.t("translation.providerConsent"),useUnmergedTree=true).assertDoesNotExist()
       assertTrue(container.sessionManager.translationSession().requestId.isBlank())
       assertFalse(container.sessionManager.translationSession().translating)
      }
      val capture=System.getenv("PRECISION_COMPOSE_P5_MATRIX_CAPTURES").orEmpty()
      if(capture.isNotBlank()&&language=="zh-CN"&&((width==960&&dark)||(width==560&&!dark))){val dir=File(capture).also{it.mkdirs()};assertTrue(ImageIO.write(onRoot().captureToImage().toAwtImage(),"png",File(dir,"${if(dark)"dark" else "light"}-$width-$tool.png")))}
     }
    }
   }finally{container.close();root.toFile().deleteRecursively()}
  }
 }
}
