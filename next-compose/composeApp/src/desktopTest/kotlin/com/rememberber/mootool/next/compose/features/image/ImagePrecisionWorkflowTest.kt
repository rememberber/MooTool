package com.rememberber.mootool.next.compose.features.image
import androidx.compose.ui.test.*
import com.rememberber.mootool.next.compose.app.*
import com.rememberber.mootool.next.compose.domain.*
import com.rememberber.mootool.next.compose.storage.*
import com.rememberber.mootool.next.compose.ui.theme.AppMooTheme
import kotlin.io.path.createTempDirectory
import kotlin.test.*
import java.awt.image.BufferedImage
class ImagePrecisionWorkflowTest {
 @Test fun cancelledCaptureCompletesOnlyItsOwnGeneration(){
  val session=com.rememberber.mootool.next.compose.sessions.ImageSession();val first=++session.workGeneration;session.busy=true;session.cancelled=true
  assertTrue(session.completeWork(first));assertFalse(session.busy)
  val second=++session.workGeneration;session.busy=true;session.cancelled=false
  assertFalse(session.completeWork(first));assertTrue(session.busy);assertTrue(session.completeWork(second));assertFalse(session.busy)
 }
 @OptIn(ExperimentalTestApi::class)
 @Test fun rapidSelectionPublishesOnlyCurrentAsset(){
  val root=createTempDirectory("image-selection-")
  val dirs=AppPaths.resolve(root.resolve("profile").toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
  val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
  val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
  try{
   val library=container.imageLibrary
   val one=library.save("first.png",BufferedImage(1500,1200,BufferedImage.TYPE_INT_RGB),false)
   val two=library.save("second.png",BufferedImage(21,19,BufferedImage.TYPE_INT_RGB),false)
   val session=container.sessionManager.imageSession();session.currentName=one.name
   runDesktopComposeUiTest(width=960,height=650){
    setContent{AppMooTheme(container,true){ImageScreen(container,false)}};waitUntil(timeoutMillis=10000){session.currentName==one.name}
    waitUntil(timeoutMillis=10000){onAllNodesWithText(one.name).fetchSemanticsNodes().isNotEmpty()};waitForIdle()
    onNodeWithText(two.name).performClick();onNodeWithText(one.name).performClick();onNodeWithText(two.name).performClick()
    waitUntil(timeoutMillis=10000){session.currentName==two.name&&onAllNodesWithContentDescription(two.name).fetchSemanticsNodes().isNotEmpty()};waitForIdle()
    assertEquals(two.name,session.currentName);onNodeWithContentDescription(two.name).assertIsDisplayed()
    assertTrue(onAllNodesWithContentDescription(one.name).fetchSemanticsNodes().isEmpty())
   }
  }finally{container.close();root.toFile().deleteRecursively()}
 }
 @OptIn(ExperimentalTestApi::class)
 @Test fun actualCompressionKeepsSourceAndExactEncodedQuality(){
  for(width in listOf(960,560)){
   val root=createTempDirectory("image-precision-")
   val dirs=AppPaths.resolve(root.resolve("profile").toString()).also{it.ensureCreated()};val repo=SettingsRepository(dirs)
   val initial=repo.load();repo.save(initial.copy(general=initial.general.copy(language="en-US",autoCheckUpdates=false,autoDownloadUpdates=false,trayEnabled=false,legacyMigrationHintDismissed=true),appearance=initial.appearance.copy(interfaceStyle="precision",theme="dark",accentColor="yellow")))
   val db=AppDatabase(dirs);val container=AppContainer(dirs,repo,db,HistoryRepository(db),LegacyMigrationRowRepository(db),SessionStore(db))
   try{
    val image=BufferedImage(120,100,BufferedImage.TYPE_INT_RGB);val r=java.util.Random(13)
    for(y in 0 until image.height)for(x in 0 until image.width)image.setRGB(x,y,r.nextInt())
    val source=container.imageLibrary.save("synthetic.jpg",image,true)
    val original=container.imageLibrary.read(source.name)
    val expected=ImageEngine.encodeCompressed(original.image,true,CompressImageOptions(.35f,.5f,ImageOutputFormat.Jpeg))
    val session=container.sessionManager.imageSession();session.currentName=source.name;session.selectedNames=listOf(source.name)
    session.compressQuality=35;session.compressScale=50;session.compressFormat=ImageOutputFormat.Jpeg;session.outputMode=ImageOutputMode.Keep;session.compressOpen=true
    runDesktopComposeUiTest(width=width,height=650){
      setContent{AppMooTheme(container,true){ImageScreen(container,false)}};waitForIdle()
      onNodeWithTag("image-compress-start").assertIsDisplayed().performClick()
      waitUntil(timeoutMillis=10000){!session.busy&&container.imageLibrary.list().any{it.name.contains("compressed")}}
      waitForIdle();val output=container.imageLibrary.read(container.imageLibrary.list().first{it.name.contains("compressed")}.name)
      assertContentEquals(expected,output.bytes);assertContentEquals(original.bytes,container.imageLibrary.read(source.name).bytes)
      assertEquals(60,output.width);assertEquals(50,output.height)
    }
   }finally{container.close();root.toFile().deleteRecursively()}
  }
 }
}
