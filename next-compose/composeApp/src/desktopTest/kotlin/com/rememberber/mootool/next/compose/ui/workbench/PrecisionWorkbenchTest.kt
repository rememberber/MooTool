package com.rememberber.mootool.next.compose.ui.workbench
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.*
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.input.key.Key
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.model.*
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import java.io.File
import javax.imageio.ImageIO
import kotlin.io.path.createTempDirectory
import kotlin.test.*
class PrecisionWorkbenchTest {
 @OptIn(ExperimentalTestApi::class)
 @Test fun actualWorkbenchRoutesAndFavoritesAcrossVisualMatrix(){
  for(width in listOf(560,960,1200,1440))for(language in listOf("zh-CN","en-US","ja-JP"))for(dark in listOf(true,false)) {
   val root=createTempDirectory("precision-workbench-ui-");val directories=AppPaths.resolve(root.toString()).also{it.ensureCreated()};val repo=SettingsRepository(directories);val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language=language,autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme=if(dark)"dark" else "light",accentColor="yellow")));val database=AppDatabase(directories);val container=AppContainer(directories,repo,database,HistoryRepository(database),LegacyMigrationRowRepository(database),SessionStore(database))
   try {runDesktopComposeUiTest(width=width,height=if(width<=960)650 else 790){
      setContent{AppMooTheme(container,dark){Workbench(container,true)}};waitForIdle();onNodeWithTag("precision-chrome").assertIsDisplayed();onNodeWithTag("precision-tool-quick-json").performScrollTo().assertIsDisplayed();onNodeWithTag("precision-favorite-quick-json").performScrollTo().performClick();waitForIdle();assertTrue("json" in container.settings.value.workspace.favoriteToolIds);onNodeWithTag("precision-tool-quick-json").performScrollTo().assertIsDisplayed()
      val capture=System.getProperty("precision.compose.captures","").ifBlank{System.getenv("PRECISION_COMPOSE_CAPTURES").orEmpty()};fun capturePage(page:String){if(capture.isNotBlank()&&language=="zh-CN"&&width in listOf(960,1440)){val dir=File(capture);dir.mkdirs();assertTrue(ImageIO.write(onRoot().captureToImage().toAwtImage(),"png",File(dir,"${if(dark)"dark" else "light"}-$width-$page.png")))}}
      capturePage("home");onNodeWithTag("precision-command-search").performClick();waitForIdle();assertTrue(container.searchOpen.value);val query=onNodeWithTag("precision-search-query");query.performTextInput("no-such-tool-9713");waitForIdle();onNodeWithText(container.t("app.search.empty")).assertIsDisplayed();query.performTextClearance();query.performTextInput("calculator");waitForIdle();query.performKeyInput{pressKey(Key.Enter)};waitForIdle();assertEquals(ToolId.Calculator,container.activeTool.value);onNodeWithTag("precision-tab-mootool").performClick();waitForIdle();// The offscreen Compose scene has no AWT LocalInteropContainer. Verify the native SwingPanel JSON route separately in the real packaged application; here exercise an actual Compose-only tool route.
      onNodeWithTag("precision-tool-all-calculator").performScrollTo().performClick();waitForIdle();assertEquals(ToolId.Calculator,container.activeTool.value);onNodeWithTag("precision-tab-calculator").assertIsDisplayed();capturePage("calculator")
      onNodeWithTag("precision-settings").performClick();waitForIdle();assertTrue(container.showSettings.value);capturePage("settings");onNodeWithTag("precision-settings-nav-about").performScrollTo().performClick();waitForIdle();assertEquals("about",container.settingsNavCategoryId);onNodeWithTag("precision-tab-mootool").performClick();waitForIdle();assertEquals(ToolId.Mootool,container.activeTool.value);assertFalse(container.showSettings.value);assertTrue("json" in repo.current.workspace.favoriteToolIds)
    }} finally {container.close();root.toFile().deleteRecursively()}
  }
 }
}
